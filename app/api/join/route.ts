import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { DEFAULT_UA, fetchInvite, fetchMe, parseInviteCode, postJoin } from "@/lib/discord";
import { CaptchaError, reportFeedback, solveHcaptcha } from "@/lib/nonecap";
import { sleep } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_TOKENS = 500;
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

type Job = { index: number; label: string; token: string };

type Ev =
  | { type: "log"; message: string }
  | { type: "start"; index: number; label: string; user?: string }
  | { type: "captcha"; index: number; label: string; message: string }
  | { type: "result"; index: number; label: string; status: "joined" | "failed" | "skipped"; message: string }
  | { type: "done"; summary: Record<string, number> };

function parseJobs(raw: string): Job[] {
  const jobs: Job[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = t.split("|");
    const label = parts.length > 1 ? parts[0].trim() : "";
    const token = (parts.length > 1 ? parts.slice(1).join("|") : parts[0]).trim().replace(/^Bearer\s+/i, "");
    if (!token) continue;
    jobs.push({ index: jobs.length, label: label || `token ${jobs.length + 1}`, token });
  }
  return jobs;
}

export async function POST(req: NextRequest) {
  let input: any;
  try {
    input = await req.json();
  } catch {
    return Response.json({ error: "JSON が不正です" }, { status: 400 });
  }

  const code = parseInviteCode(String(input.invite ?? ""));
  if (!code) return Response.json({ error: "招待リンク / コードが不正です" }, { status: 400 });

  const jobs = parseJobs(String(input.tokens ?? ""));
  if (!jobs.length) return Response.json({ error: "トークンを入力してください" }, { status: 400 });
  if (jobs.length > MAX_TOKENS) return Response.json({ error: `トークンは最大 ${MAX_TOKENS} 件です` }, { status: 400 });

  const apiKey = String(input.nonecapKey ?? "").trim();
  const dryRun = Boolean(input.dryRun);
  if (!apiKey && !dryRun) return Response.json({ error: "NoneCap APIキーを入力してください" }, { status: 400 });

  const proxies = String(input.proxies ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const delayMs = clamp(Number(input.delayMs) || 0, 0, 60_000);
  const concurrency = clamp(Number(input.concurrency) || 1, 1, 10);
  const maxAttempts = clamp(Number(input.maxAttempts) || 3, 1, 6);
  const verifyTokens = input.verifyTokens !== false;
  const wantFeedback = input.reportFeedback !== false;

  const enc = new TextEncoder();
  let aborted = false;

  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      aborted = true;
    },
    async start(controller) {
      let open = true;
      const emit = (ev: Ev) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(ev) + "\n"));
        } catch {
          open = false;
        }
      };

      const summary = { total: jobs.length, joined: 0, failed: 0, skipped: 0, captchaSolved: 0, captchaFailed: 0 };

      const runJob = async (job: Job) => {
        const proxy = proxies.length ? proxies[job.index % proxies.length] : null;
        let ua = DEFAULT_UA;
        const finish = (status: "joined" | "failed" | "skipped", message: string) => {
          summary[status] += 1;
          emit({ type: "result", index: job.index, label: job.label, status, message });
        };

        emit({ type: "start", index: job.index, label: job.label });

        if (verifyTokens) {
          const me = await fetchMe(job.token, ua, proxy);
          if (!me.ok) {
            finish("failed", me.status === 401 ? "トークンが無効" : `ユーザー取得失敗 (HTTP ${me.status})`);
            return;
          }
          emit({ type: "start", index: job.index, label: job.label, user: me.user.username });
        }

        const invite = await fetchInvite(code, job.token, proxy);
        if (invite.status === 404) return finish("failed", "招待が無効 / 期限切れ");
        if (invite.status === 429) await sleep((Number(invite.body.retry_after) || 3) * 1000);

        if (dryRun) return finish("skipped", `参加可能: ${invite.body.guild?.name ?? code}`);

        const sessionId = randomUUID();
        let attempt = 0;
        let rateRetries = 0;
        let captcha: { key: string; rqToken?: string | null; captchaSessionId?: string | null; solveId: string } | null = null;

        while (attempt < maxAttempts && !aborted) {
          attempt += 1;
          const res = await postJoin({
            code,
            token: job.token,
            ua,
            proxy,
            sessionId,
            captchaKey: captcha?.key ?? null,
            rqToken: captcha?.rqToken ?? null,
            captchaSessionId: captcha?.captchaSessionId ?? null,
          });

          if (res.status === 200 || res.status === 204) {
            if (captcha && wantFeedback) await reportFeedback(apiKey, captcha.solveId, "accepted");
            return finish("joined", res.body.guild?.name ? `${res.body.guild.name} に参加` : "参加しました");
          }

          if (res.status === 429) {
            rateRetries += 1;
            if (rateRetries > 6) return finish("failed", "レート制限が解除されません");
            const wait = Math.max(1, res.retryAfter || 5) * 1000 + Math.random() * 400;
            emit({ type: "log", message: `${job.label}: 429 → ${Math.round(wait)}ms 待機` });
            await sleep(wait);
            attempt -= 1;
            continue;
          }

          const keys: string[] = Array.isArray(res.body.captcha_key) ? res.body.captcha_key : [];

          if (res.status === 400 && (keys.includes("captcha-required") || typeof res.body.captcha_sitekey === "string")) {
            if (!apiKey) return finish("failed", "hCaptcha 要求 / APIキー未設定");
            emit({ type: "captcha", index: job.index, label: job.label, message: "hCaptcha を解決中…" });
            try {
              const solved = await solveHcaptcha({
                apiKey,
                sitekey: res.body.captcha_sitekey,
                url: `https://discord.com/invite/${code}`,
                rqdata: res.body.captcha_rqdata,
                userAgent: ua,
                proxy,
              });
              ua = solved.userAgent ?? ua;
              captcha = {
                key: solved.token,
                rqToken: res.body.captcha_rqtoken,
                captchaSessionId: res.body.captcha_session_id,
                solveId: solved.solveId,
              };
              summary.captchaSolved += 1;
              emit({ type: "captcha", index: job.index, label: job.label, message: "解決 → 再送信" });
            } catch (err) {
              const ce = err as CaptchaError;
              summary.captchaFailed += 1;
              emit({ type: "captcha", index: job.index, label: job.label, message: `解決失敗: ${ce.message}` });
              if (!ce.retryable) return finish("failed", `captcha: ${ce.message}`);
            }
            continue;
          }

          if (keys.includes("invalid-response")) {
            if (captcha && wantFeedback) await reportFeedback(apiKey, captcha.solveId, "rejected", "invalid-response");
            captcha = null;
            emit({ type: "log", message: `${job.label}: トークン拒否 → 再取得` });
            continue;
          }
          if (res.body.code === 10008) {
            if (captcha && wantFeedback) await reportFeedback(apiKey, captcha.solveId, "rejected", "10008");
            captcha = null;
            emit({ type: "log", message: `${job.label}: 10008 → キャプチャ再取得` });
            continue;
          }
          if (res.status === 401) return finish("failed", "トークンが無効");
          if (res.status === 403) return finish("failed", res.body.message ?? "参加禁止 (403)");
          return finish("failed", `${res.body.message ?? "参加失敗"} (HTTP ${res.status})`);
        }

        if (aborted) finish("failed", "中断");
        else finish("failed", `試行回数 ${maxAttempts} を消費`);
      };

      try {
        let cursor = 0;
        const worker = async () => {
          while (!aborted) {
            const job = jobs[cursor++];
            if (!job) return;
            try {
              await runJob(job);
            } catch (err) {
              summary.failed += 1;
              emit({ type: "result", index: job.index, label: job.label, status: "failed", message: (err as Error).message });
            }
            if (delayMs && !aborted) await sleep(delayMs);
          }
        };

        await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
        emit({ type: "done", summary });
      } catch (err) {
        emit({ type: "log", message: `致命的エラー: ${(err as Error).message}` });
        emit({ type: "done", summary });
      } finally {
        open = false;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
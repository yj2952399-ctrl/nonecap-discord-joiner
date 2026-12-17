"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Field, inputCls } from "@/components/Field";
import { ResultRow, type Row } from "@/components/ResultRow";

const STORE = "ndj:settings";

type Settings = {
  invite: string;
  tokens: string;
  nonecapKey: string;
  proxies: string;
  delayMs: number;
  concurrency: number;
  maxAttempts: number;
  verifyTokens: boolean;
  reportFeedback: boolean;
  dryRun: boolean;
};

const DEFAULTS: Settings = {
  invite: "",
  tokens: "",
  nonecapKey: "",
  proxies: "",
  delayMs: 1200,
  concurrency: 2,
  maxAttempts: 3,
  verifyTokens: true,
  reportFeedback: true,
  dryRun: false,
};

type Invite = {
  name: string;
  members: number | null;
  online: number | null;
  guildId: string | null;
};

export default function Page() {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [rows, setRows] = useState<Record<number, Row>>({});
  const [logs, setLogs] = useState<string[]>([]);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [inviteErr, setInviteErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [summary, setSummary] = useState<Record<string, number> | null>(null);
  const abort = useRef<AbortController | null>(null);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      try {
        setS({ ...DEFAULTS, ...JSON.parse(raw) });
      } catch {}
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify(s));
  }, [s]);

  // 招待プレビュー
  useEffect(() => {
    const code = s.invite.trim();
    setInvite(null);
    setInviteErr(null);
    if (!code) return;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/invite?code=${encodeURIComponent(code)}`);
        const data = await res.json();
        if (!res.ok) setInviteErr(data.error ?? "取得失敗");
        else setInvite(data);
      } catch {
        setInviteErr("取得失敗");
      }
    }, 600);
    return () => clearTimeout(t);
  }, [s.invite]);

  const tokenCount = s.tokens.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length;

  const push = (row: Row) => setRows((p) => ({ ...p, [row.index]: { ...p[row.index], ...row } }));

  const start = useCallback(async () => {
    if (!s.invite.trim() || tokenCount === 0) return;
    if (!s.nonecapKey.trim() && !s.dryRun) return;

    setRows({});
    setLogs([]);
    setSummary(null);
    setRunning(true);

    const ac = new AbortController();
    abort.current = ac;

    try {
      const res = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
        signal: ac.signal,
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        setLogs([`起動失敗: ${data.error ?? res.status}`]);
        return;
      }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let ev: any;
          try {
            ev = JSON.parse(line);
          } catch {
            continue;
          }
          if (ev.type === "start") push({ index: ev.index, label: ev.label, user: ev.user, status: "pending" });
          else if (ev.type === "captcha") push({ index: ev.index, label: ev.label, status: "captcha", message: ev.message });
          else if (ev.type === "result") push({ index: ev.index, label: ev.label, status: ev.status, message: ev.message });
          else if (ev.type === "log") setLogs((p) => [...p.slice(-80), ev.message]);
          else if (ev.type === "done") setSummary(ev.summary);
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setLogs((p) => [...p, `通信エラー: ${(err as Error).message}`]);
    } finally {
      setRunning(false);
      abort.current = null;
    }
  }, [s, tokenCount]);

  const sorted = Object.values(rows).sort((a, b) => a.index - b.index);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Discord Joiner</h1>
          <p className="mt-1 text-[12px] text-neutral-500">
            hCaptcha は NoneCap API で解決。変数はすべてこの画面から入力し、ブラウザにのみ保存されます。
          </p>
        </div>
        <div className="flex items-center gap-2 text-[12px]">
          <span className="rounded-full border border-neutral-800 px-2.5 py-1 text-neutral-400">tokens {tokenCount}</span>
          {running ? (
            <button onClick={() => abort.current?.abort()} className="rounded-lg border border-red-900 bg-red-950/50 px-3 py-1.5 font-medium text-red-300 hover:bg-red-950">
              停止
            </button>
          ) : (
            <button onClick={start} className="rounded-lg bg-white px-3 py-1.5 font-semibold text-black hover:bg-neutral-200">
              参加実行
            </button>
          )}
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/30 p-4">
          <Field label="招待リンク / コード" hint="discord.gg/xxxx">
            <input className={inputCls} value={s.invite} onChange={(e) => set("invite", e.target.value)} placeholder="https://discord.gg/abcd1234" />
          </Field>

          {invite ? (
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-[12px]">
              <p className="font-medium text-neutral-200">{invite.name}</p>
              <p className="mt-0.5 text-neutral-500">
                {invite.members?.toLocaleString() ?? "?"} 人 / オンライン {invite.online?.toLocaleString() ?? "?"}
              </p>
            </div>
          ) : null}
          {inviteErr ? <p className="text-[12px] text-red-400">{inviteErr}</p> : null}

          <Field label="トークン" hint="1行1個 / label|token">
            <textarea
              className={`${inputCls} h-40 resize-y font-mono text-[11px] leading-5`}
              value={s.tokens}
              onChange={(e) => set("tokens", e.target.value)}
              placeholder={"main|MTAx...\nsub|MTEy..."}
              spellCheck={false}
            />
          </Field>

          <Field label="NoneCap APIキー" hint="nc_live_…">
            <input className={`${inputCls} font-mono`} value={s.nonecapKey} onChange={(e) => set("nonecapKey", e.target.value)} placeholder="nc_live_..." spellCheck={false} />
          </Field>

          <Field label="プロキシ（任意・1行1個でローテーション）" hint="http:// / socks5://">
            <textarea
              className={`${inputCls} h-20 resize-y font-mono text-[11px] leading-5`}
              value={s.proxies}
              onChange={(e) => set("proxies", e.target.value)}
              placeholder="http://user:pass@host:port"
              spellCheck={false}
            />
          </Field>

          <div className="grid grid-cols-3 gap-3">
            <Field label="間隔(ms)">
              <input type="number" min={0} step={100} className={inputCls} value={s.delayMs} onChange={(e) => set("delayMs", Number(e.target.value))} />
            </Field>
            <Field label="並列">
              <input type="number" min={1} max={10} className={inputCls} value={s.concurrency} onChange={(e) => set("concurrency", Number(e.target.value))} />
            </Field>
            <Field label="captcha試行">
              <input type="number" min={1} max={6} className={inputCls} value={s.maxAttempts} onChange={(e) => set("maxAttempts", Number(e.target.value))} />
            </Field>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-2 text-[12px] text-neutral-400">
            {(
              [
                ["verifyTokens", "トークン検証"],
                ["reportFeedback", "NoneCapへ結果報告"],
                ["dryRun", "検証のみ(参加しない)"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={s[k]} onChange={(e) => set(k, e.target.checked)} className="size-3.5 accent-white" />
                {label}
              </label>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          {summary ? (
            <div className="flex flex-wrap gap-2 text-[12px]">
              <span className="rounded border border-emerald-900/60 px-2 py-1 text-emerald-300">参加 {summary.joined}</span>
              <span className="rounded border border-red-900/60 px-2 py-1 text-red-300">失敗 {summary.failed}</span>
              <span className="rounded border border-neutral-800 px-2 py-1 text-neutral-400">captcha {summary.captchaSolved}/{summary.captchaFailed}</span>
            </div>
          ) : null}

          <div className="max-h-[62vh] space-y-1.5 overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-900/20 p-2">
            {sorted.length === 0 ? (
              <p className="px-2 py-6 text-center text-[12px] text-neutral-600">結果がここに表示されます</p>
            ) : (
              sorted.map((row) => <ResultRow key={row.index} row={row} />)
            )}
          </div>

          {logs.length ? (
            <pre className="max-h-32 overflow-y-auto rounded-lg border border-neutral-800 bg-black/40 p-2 font-mono text-[11px] leading-5 text-neutral-500">
              {logs.join("\n")}
            </pre>
          ) : null}
        </section>
      </div>
    </main>
  );
}
import { dFetch } from "./http";

const BASE = "https://api.nonecap.com";

export class CaptchaError extends Error {
  code: string;
  retryable: boolean;
  solveId?: string;
  constructor(message: string, code: string, retryable = false, solveId?: string) {
    super(message);
    this.name = "CaptchaError";
    this.code = code;
    this.retryable = retryable;
    this.solveId = solveId;
  }
}

export type Solved = { token: string; userAgent: string | null; solveId: string };

function terminal(solve: any, solveId: string): Solved {
  if (solve?.status === "solved" && typeof solve.token === "string") {
    return { token: solve.token, userAgent: solve.user_agent ?? null, solveId };
  }
  const err = solve?.error ?? {};
  throw new CaptchaError(
    err.message ?? `solve ended as ${solve?.status ?? "unknown"}`,
    err.code ?? "solve_failed",
    Boolean(err.retryable),
    solveId,
  );
}

type SolveArgs = {
  apiKey: string;
  sitekey: string;
  url: string;
  rqdata?: string | null;
  userAgent?: string | null;
  proxy?: string | null;
  timeoutMs?: number;
};

export async function solveHcaptcha(a: SolveArgs): Promise<Solved> {
  const deadline = Date.now() + (a.timeoutMs ?? 180_000);
  const payload: Record<string, unknown> = {
    type: a.rqdata ? "hcaptcha_enterprise" : "hcaptcha",
    sitekey: a.sitekey,
    url: a.url,
  };
  if (a.rqdata) payload.rqdata = a.rqdata;
  if (a.userAgent) payload.user_agent = a.userAgent;
  if (a.proxy) payload.proxy = a.proxy;

  const res = await dFetch(`${BASE}/v1/solves?wait=90`, {
    method: "POST",
    headers: { Authorization: `Bearer ${a.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body: any = await res.json().catch(() => ({}));

  if (res.status === 401) throw new CaptchaError("NoneCap APIキーが無効です", "unauthorized");
  if (res.status === 402) throw new CaptchaError(body?.error?.message ?? "NoneCap のクレジットが不足しています", "insufficient_credits");
  if (res.status === 429) throw new CaptchaError(body?.error?.message ?? "NoneCap レート制限", body?.error?.code ?? "rate_limited", true);
  if (res.status !== 200 && res.status !== 202) {
    throw new CaptchaError(body?.error?.message ?? `NoneCap HTTP ${res.status}`, body?.error?.code ?? "nonecap_error", true);
  }

  if (res.status === 200) return terminal(body, body.id);

  const id: string = body.id;
  while (Date.now() < deadline) {
    const poll = await dFetch(`${BASE}/v1/solves/${id}?wait=60`, { headers: { Authorization: `Bearer ${a.apiKey}` } });
    const p: any = await poll.json().catch(() => ({}));
    if (poll.status === 200) return terminal(p, id);
    if (poll.status !== 202) throw new CaptchaError(p?.error?.message ?? `poll HTTP ${poll.status}`, p?.error?.code ?? "poll_failed", true, id);
  }
  throw new CaptchaError("キャプチャ解決がタイムアウトしました", "timeout", true, id);
}

export async function reportFeedback(
  apiKey: string,
  solveId: string,
  outcome: "accepted" | "rejected" | "unused" | "error",
  reason?: string,
) {
  await dFetch(`${BASE}/v1/solves/${solveId}/feedback`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ outcome, reason }),
  }).catch(() => undefined);
}
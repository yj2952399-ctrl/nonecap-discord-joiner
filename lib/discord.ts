import { dFetch } from "./http";

export const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

const API = "https://discord.com/api/v9";

function chromeVersion(ua: string) {
  return /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? "138.0.0.0";
}

function superProperties(ua: string) {
  return Buffer.from(
    JSON.stringify({
      os: "Windows",
      browser: "Chrome",
      device: "",
      system_locale: "en-US",
      browser_user_agent: ua,
      browser_version: chromeVersion(ua),
      os_version: "10",
      referrer: "",
      referring_domain: "",
      referrer_current: "",
      referring_domain_current: "",
      release_channel: "stable",
      client_build_number: 355000,
      client_event_source: null,
    }),
  ).toString("base64");
}

function headers(token: string | null, ua: string, extra: Record<string, string> = {}) {
  const h: Record<string, string> = {
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Content-Type": "application/json",
    Origin: "https://discord.com",
    Referer: "https://discord.com/channels/@me",
    "User-Agent": ua,
    "X-Debug-Options": "bugReporterEnabled",
    "X-Discord-Locale": "en-US",
    "X-Discord-Timezone": "Asia/Tokyo",
    "X-Super-Properties": superProperties(ua),
    ...extra,
  };
  if (token) h.Authorization = token;
  return h;
}

type FetchRes = Awaited<ReturnType<typeof dFetch>>;

async function json(res: FetchRes) {
  try {
    return (await res.json()) as Record<string, any>;
  } catch {
    return {} as Record<string, any>;
  }
}

export function parseInviteCode(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts[0] === "invite" && parts[1]) return parts[1];
      if (u.hostname.endsWith("discord.gg") && parts[0]) return parts[0];
      return parts[0] ?? null;
    } catch {
      return null;
    }
  }
  return s.split(/[?#/\s]/)[0] || null;
}

export async function fetchMe(token: string, ua: string, proxy?: string | null) {
  const res = await dFetch(`${API}/users/@me`, { headers: headers(token, ua) }, proxy);
  const body = await json(res);
  return { ok: res.status === 200, status: res.status, user: body as { id?: string; username?: string } };
}

export async function fetchInvite(code: string, token: string | null, proxy?: string | null) {
  const res = await dFetch(
    `${API}/invites/${code}?with_counts=true&with_expiration=true&inputValue=${encodeURIComponent(code)}`,
    { headers: headers(token, DEFAULT_UA) },
    proxy,
  );
  const body = await json(res);
  return { status: res.status, body };
}

export type JoinArgs = {
  code: string;
  token: string;
  ua: string;
  proxy?: string | null;
  sessionId: string;
  captchaKey?: string | null;
  rqToken?: string | null;
  captchaSessionId?: string | null;
};

export async function postJoin(a: JoinArgs) {
  const extra: Record<string, string> = {};
  const body: Record<string, unknown> = { session_id: a.sessionId };

  if (a.captchaKey) {
    body.captcha_key = a.captchaKey;
    extra["X-Captcha-Key"] = a.captchaKey;
  }
  if (a.rqToken) extra["X-Captcha-Rqtoken"] = a.rqToken;
  if (a.captchaSessionId) extra["X-Captcha-Session-Id"] = a.captchaSessionId;

  const res = await dFetch(
    `${API}/invites/${a.code}`,
    { method: "POST", headers: headers(a.token, a.ua, extra), body: JSON.stringify(body) },
    a.proxy,
  );
  const payload = await json(res);
  const retryAfter = Number(res.headers.get("retry-after")) || Number(payload.retry_after) || 0;
  return { status: res.status, body: payload, retryAfter };
}
import { dFetch } from "./http";

export const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const API = "https://discord.com/api/v9";
const FALLBACK_BUILD = 420000;

function chromeVersion(ua: string) {
  return /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? "143.0.0.0";
}

let buildCache: { n: number; at: number } | null = null;
let buildInflight: Promise<number> | null = null;

async function fetchBuild(): Promise<number> {
  try {
    const res = await dFetch("https://discord.com/app", {
      headers: { "User-Agent": DEFAULT_UA, Accept: "text/html" },
    });
    const html = await res.text();
    const m = /BUILD_NUMBER\s*:\s*"?(\d{5,})"?/.exec(html);
    if (m) {
      const n = Number(m[1]);
      buildCache = { n, at: Date.now() };
      return n;
    }
  } catch {
    /* ignore */
  }
  return buildCache?.n ?? FALLBACK_BUILD;
}

async function getBuildNumber(): Promise<number> {
  if (buildCache && Date.now() - buildCache.at < 1_800_000) return buildCache.n;
  if (!buildInflight) {
    buildInflight = fetchBuild().finally(() => {
      buildInflight = null;
    });
  }
  return buildInflight;
}

async function superProperties(ua: string) {
  const build = await getBuildNumber();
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
      client_build_number: build,
      client_event_source: null,
    }),
  ).toString("base64");
}

async function headers(token: string | null, ua: string, extra: Record<string, string> = {}) {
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
    "X-Super-Properties": await superProperties(ua),
    ...extra,
  };
  if (token) h.Authorization = token;
  return h;
}

type FetchRes = Awaited<ReturnType<typeof dFetch>>;

async function readBody(res: FetchRes) {
  let text = "";
  try {
    text = await res.text();
  } catch {
    /* ignore */
  }
  let body: Record<string, any> = {};
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") body = parsed as Record<string, any>;
    } catch {
      /* 非JSON */
    }
  }
  return { body, text };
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
  const res = await dFetch(`${API}/users/@me`, { headers: await headers(token, ua) }, proxy);
  const { body } = await readBody(res);
  return { ok: res.status === 200, status: res.status, user: body as { id?: string; username?: string } };
}

export async function fetchInvite(code: string, token: string | null, proxy?: string | null) {
  const res = await dFetch(
    `${API}/invites/${code}?with_counts=true&with_expiration=true&inputValue=${encodeURIComponent(code)}`,
    { headers: await headers(token, DEFAULT_UA) },
    proxy,
  );
  const { body, text } = await readBody(res);
  return { status: res.status, body, text };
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
  const extra: Record<string, string> = {
    Referer: `https://discord.com/invite/${a.code}`,
  };
  const body: Record<string, unknown> = { session_id: a.sessionId };

  if (a.captchaKey) {
    body.captcha_key = a.captchaKey;
    extra["X-Captcha-Key"] = a.captchaKey;
  }
  if (a.rqToken) {
    body.captcha_rqtoken = a.rqToken;
    extra["X-Captcha-Rqtoken"] = a.rqToken;
  }
  if (a.captchaSessionId) extra["X-Captcha-Session-Id"] = a.captchaSessionId;

  const res = await dFetch(
    `${API}/invites/${a.code}`,
    { method: "POST", headers: await headers(a.token, a.ua, extra), body: JSON.stringify(body) },
    a.proxy,
  );
  const { body: payload, text } = await readBody(res);
  const retryAfter = Number(res.headers.get("retry-after")) || Number(payload.retry_after) || 0;

  if (!payload.message) {
    payload.message = text.trim().startsWith("<")
      ? "DiscordがHTMLを返却（ヘッダ/UAで弾かれている可能性）"
      : `body: ${text.slice(0, 200).trim() || "(空)"}`;
  }
  if (payload.code) payload.message = `${payload.message} [code ${payload.code}]`;

  return { status: res.status, body: payload, text, retryAfter };
}
import { fetch as undiciFetch, ProxyAgent, type Dispatcher } from "undici";

const agents = new Map<string, Dispatcher>();

export function agentFor(proxy?: string | null): Dispatcher | undefined {
  const key = proxy?.trim();
  if (!key) return undefined;
  let a = agents.get(key);
  if (!a) {
    a = new ProxyAgent(key);
    agents.set(key, a);
  }
  return a;
}

/** Discord / NoneCap への全リクエストはここを通す（プロキシを dispatcher で適用） */
export async function dFetch(url: string, init: RequestInit = {}, proxy?: string | null) {
  return undiciFetch(url, { ...init, dispatcher: agentFor(proxy) } as never);
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
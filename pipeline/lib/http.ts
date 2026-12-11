const UA = 'rally-gm-dashboard (open data fetcher)';

async function attempt(url: string, timeoutMs: number): Promise<Response> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res;
}

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw last;
}

export const getJson = <T>(url: string, timeoutMs = 30_000) =>
  withRetry(async () => (await (await attempt(url, timeoutMs)).json()) as T);

export const getBytes = (url: string, timeoutMs = 120_000) =>
  withRetry(async () => new Uint8Array(await (await attempt(url, timeoutMs)).arrayBuffer()));

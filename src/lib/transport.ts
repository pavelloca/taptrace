import { REQUEST_TIMEOUT_MS } from '../config';

/**
 * `fetch` with an abort timeout. Promise.race guarantees the caller is released
 * even if native fetch fails to reject on abort (seen on iOS when a tunneled
 * response stalls).
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Request timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([
      fetch(url, { ...init, signal: controller.signal }),
      timeout,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function postJson(
  url: string,
  body: unknown,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  return fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
}

/** Returns true when the receiver answers `GET /health` with `{ ok: true }`. */
export async function probeReceiver(baseUrl: string, timeoutMs = 6000): Promise<boolean> {
  try {
    const response = await fetchWithTimeout(`${baseUrl}/health`, { method: 'GET' }, timeoutMs);
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    return Boolean(
      payload && typeof payload === 'object' && (payload as { ok?: unknown }).ok === true,
    );
  } catch {
    return false;
  }
}

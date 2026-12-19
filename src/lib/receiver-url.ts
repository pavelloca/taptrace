/**
 * Resolve the receiver base URL (no trailing slash) from an explicit override
 * or the Expo dev-server host.
 *
 * - `override` wins when non-empty.
 * - LAN IPv4 hosts (and `.local` names) talk to the receiver directly on `port`.
 * - `localhost` / `127.0.0.1` assume a simulator sharing the machine.
 * - Anything else is treated as an Expo tunnel host; the receiver API is
 *   proxied by the Metro dev server at `https://<host>` (see metro.config.js).
 */
export function resolveReceiverUrl(
  hostUri: string | null | undefined,
  override?: string | null,
  port: number = 8010,
): string | null {
  const explicit = normalizeBaseUrl(override);
  if (explicit) return explicit;

  const raw = (hostUri ?? '').trim();
  if (!raw) return null;

  const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const hostAndPath = withoutScheme.split('/')[0];
  const host = stripPort(hostAndPath).toLowerCase();
  if (!host) return null;

  if (isLanIpv4(host) || host.endsWith('.local')) {
    return `http://${host}:${port}`;
  }
  if (host === 'localhost' || host === '127.0.0.1') {
    return `http://127.0.0.1:${port}`;
  }
  return `https://${host}`;
}

function normalizeBaseUrl(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : null;
}

function stripPort(hostPort: string): string {
  // IPv4 or hostname, optionally followed by :port.
  if (hostPort.startsWith('[')) {
    const end = hostPort.indexOf(']');
    return end === -1 ? '' : hostPort.slice(1, end);
  }
  return hostPort.split(':')[0];
}

function isLanIpv4(host: string): boolean {
  if (/^(?:10\.|192\.168\.)/.test(host)) return true;
  const match = /^172\.(\d{1,3})\./.exec(host);
  if (!match) return false;
  const second = Number(match[1]);
  return second >= 16 && second <= 31;
}

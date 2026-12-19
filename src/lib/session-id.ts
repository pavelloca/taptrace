/**
 * Session identifiers look like `s_20261218_215238`: a local-time timestamp
 * that is easy to read and safe to use as a file name.
 */
export function createSessionId(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const y = date.getFullYear();
  const mo = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const h = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const s = pad(date.getSeconds());
  return `s_${y}${mo}${d}_${h}${mi}${s}`;
}

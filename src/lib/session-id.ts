/** The timestamp sorts captures locally; the suffix distinguishes simultaneous starts. */
export function createSessionId(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const y = date.getFullYear();
  const mo = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const h = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const s = pad(date.getSeconds());
  const suffix = Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, '0');
  return `s_${y}${mo}${d}_${h}${mi}${s}_${suffix}`;
}

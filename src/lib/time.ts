/** Monotonic clock in milliseconds; falls back to Date.now() if unavailable. */
export function perfNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** Wall-clock time in milliseconds since the Unix epoch. */
export function epochNow(): number {
  return Date.now();
}

export const round3 = (value: number): number => Math.round(value * 1000) / 1000;
export const round5 = (value: number): number => Math.round(value * 1e5) / 1e5;
export const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

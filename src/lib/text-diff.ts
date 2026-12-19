/**
 * Minimal single-edit diff between two text states, measured in Unicode code
 * points (so emoji and surrogate pairs count as one character).
 */
export type TextEdit = {
  /** Text inserted by the edit; empty string for a pure deletion. */
  inserted: string;
  /** Number of code points removed by the edit. */
  removed: number;
  /** Code-point position in the previous text where the edit starts. */
  at: number;
};

export function diffText(prev: string, next: string): TextEdit {
  const a = Array.from(prev);
  const b = Array.from(next);

  let start = 0;
  const minLen = Math.min(a.length, b.length);
  while (start < minLen && a[start] === b[start]) start++;

  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  return {
    inserted: b.slice(start, endB).join(''),
    removed: endA - start,
    at: start,
  };
}

/** Short, storage-friendly key label for a keyboard edit. */
export function keyFromEdit(inserted: string, removed: number): string {
  if (inserted === '' && removed > 0) return 'backspace';
  if (inserted === ' ') return 'space';
  if (inserted === '\n') return 'return';
  return inserted;
}

/**
 * Split a line around every case-insensitive occurrence of `needle`, so the
 * search can mark what it matched instead of leaving the reader to find it.
 * Exported for its test; the empty needle returns the line untouched.
 */
export function splitMatches(line: string, needle: string): { text: string; hit: boolean }[] {
  if (!needle) return [{ text: line, hit: false }];
  const hay = line.toLowerCase();
  const find = needle.toLowerCase();
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (let i = hay.indexOf(find); i !== -1; i = hay.indexOf(find, at)) {
    if (i > at) out.push({ text: line.slice(at, i), hit: false });
    out.push({ text: line.slice(i, i + needle.length), hit: true });
    at = i + needle.length;
  }
  if (at < line.length) out.push({ text: line.slice(at), hit: false });
  return out;
}

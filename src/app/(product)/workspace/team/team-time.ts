/**
 * Time words as the design writes them on Team & access (30):
 * "Now", "8 min ago", "3 h ago", "Yesterday", "4 days ago", then the date.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function shortDate(t: number): string {
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function agoWord(iso: string | null | undefined, now: number): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const d = Math.max(0, now - t);
  if (d < 2 * MINUTE) return "Now";
  if (d < HOUR) return `${Math.floor(d / MINUTE)} min ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
  if (d < 2 * DAY) return "Yesterday";
  if (d < 7 * DAY) return `${Math.floor(d / DAY)} days ago`;
  return shortDate(t);
}

/** "Expires in 6 days", "Expires today", "Expired"; legacy invitations without an expiry say nothing. */
export function expiryWord(iso: string | undefined, now: number): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return undefined;
  const left = t - now;
  if (left <= 0) return "Expired";
  if (left < DAY) return "Expires today";
  const days = Math.ceil(left / DAY);
  return days === 1 ? "Expires tomorrow" : `Expires in ${days} days`;
}

/** "Dec 15, 2026, 9:57 AM" — exact time for details rows. */
export function exactTime(iso: string | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  return new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

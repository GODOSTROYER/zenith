import type { TimePoint } from "@/components/ui/time-series-scale";

/** Deterministic pseudo-noise so the gallery renders identically every time. */
function wobble(i: number, amp: number): number {
  return Math.sin(i * 1.7) * amp * 0.6 + Math.sin(i * 0.53 + 1) * amp * 0.4;
}

/** 10: an hour of p95 seconds, flat near 0.1 s until a ramp after minute 50. */
export const SERIES_10: TimePoint[] = Array.from({ length: 121 }, (_, i) => {
  const x = i / 2;
  const ramp = x < 51 ? 0 : Math.min(1.75, ((x - 51) / 5.5) ** 1.6 * 1.75);
  return { x, y: Math.max(0.02, 0.09 + wobble(i, 0.02) + ramp + (ramp > 0 ? wobble(i * 3, 0.07) : 0)) };
});

/** 27, 28: fifteen minutes crossing a 1 s limit just past minute 8. */
export const SERIES_27: TimePoint[] = Array.from({ length: 61 }, (_, i) => {
  const x = i / 4;
  const ramp = x < 5.5 ? 0 : Math.min(1.1, ((x - 5.5) / 4) * 1.1);
  return { x, y: 0.15 + wobble(i, 0.03) + ramp + (ramp > 0 ? wobble(i * 2, 0.06) : 0) };
});

/** 62: live CPU near 94%, then a projected fall to ~71%. */
export const SERIES_62_LIVE: TimePoint[] = Array.from({ length: 21 }, (_, i) => ({ x: i / 2, y: 93 + wobble(i, 1.5) }));
export const SERIES_62_PROJECTED: TimePoint[] = [
  { x: 10, y: SERIES_62_LIVE[20].y },
  ...Array.from({ length: 20 }, (_, i) => {
    const x = 10.5 + i / 2;
    return { x, y: 71 + 20 * Math.exp(-(x - 10) * 1.4) + wobble(i, 0.6) };
  }),
];

/** Minutes after 08:57 → "HH:MM". */
export function clock(minutes: number): string {
  const total = 8 * 60 + 57 + Math.round(minutes);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

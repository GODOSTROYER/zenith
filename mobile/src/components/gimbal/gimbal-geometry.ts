/**
 * Every length of the character, derived from its box so it reads the same
 * from a 40pt list mark to a 200pt hero. Strokes scale with size and never
 * fall below what stays visible on a tilted ring.
 */
export interface GimbalGeometry {
  size: number;
  centre: number;
  /** which of the three rings are drawn (inner, middle, outer) */
  rings: number[];
  /** ring radius by index */
  ringRadius: number[];
  /** ring stroke by index */
  ringStroke: number[];
  /** how far each ring is pulled off centre when blocked, [x, y] */
  ringOffset: [number, number][];
  /** rings pass in front of the core as well as behind it */
  layered: boolean;
  socketRadius: number;
  coreRadius: number;
  apertureRadius: number;
  /** how far the aperture can glance from centre */
  gaze: number;
  /** diameter of the verified acknowledgement ring at rest */
  pulseDiameter: number;
  pulseStroke: number;
}

const RING_RADIUS = [0.5, 0.68, 0.86];
const RING_OFFSET: [number, number][] = [
  [-0.02, 0.012],
  [0.028, -0.014],
  [-0.012, -0.024],
];
/** Below this the middle ring and the depth layering only add noise. */
const COMPACT_BELOW = 56;

export function gimbalGeometry(size: number): GimbalGeometry {
  const half = size / 2;
  const compact = size < COMPACT_BELOW;
  const stroke = Math.min(4, Math.max(1.4, size * 0.021));
  return {
    size,
    centre: half,
    rings: compact ? [0, 2] : [0, 1, 2],
    ringRadius: RING_RADIUS.map((r) => r * half),
    ringStroke: [stroke, stroke * 1.15, stroke],
    ringOffset: RING_OFFSET.map(([x, y]) => [x * size, y * size] as [number, number]),
    layered: !compact,
    socketRadius: half * (compact ? 0.3 : 0.245),
    coreRadius: half * (compact ? 0.27 : 0.22),
    apertureRadius: half * (compact ? 0.115 : 0.095),
    gaze: half * 0.055,
    pulseDiameter: size * 0.74,
    pulseStroke: Math.max(1, size * 0.012),
  };
}

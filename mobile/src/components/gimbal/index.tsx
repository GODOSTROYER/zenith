/**
 * Gimbal — the Navigator's character (moving rings around a warm core).
 *
 * Exactly five workflow states come from typed application state, never from
 * assistant prose. Neutral lifecycle states must never borrow Verified's
 * success accent. Always pair the character with `GimbalStatus` (label + icon)
 * so meaning survives without motion or colour.
 *
 *   gimbal.tsx             the character (decorative, hidden from assistive tech)
 *   gimbal-status.tsx      the accessible status chip
 *   gimbal-state.ts        presentations, wording, run → presentation
 *   gimbal-motion.ts       the pose model (UI-thread worklets)
 *   use-gimbal-motion.ts   the frame loop, blink and acknowledgement, and when they may run
 *   gimbal-ring / -core / -glow · gimbal-geometry · gimbal-palette
 */
export { Gimbal, type GimbalProps } from "./gimbal";
export { GimbalStatus, type GimbalStatusProps } from "./gimbal-status";
export { GIMBAL_PRESENTATION, gimbalStateForRun, gimbalTone, type GimbalInfo, type GimbalPresentation } from "./gimbal-state";

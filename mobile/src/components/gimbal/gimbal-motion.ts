/**
 * Gimbal's pose model — a small simulation that runs on the UI thread.
 *
 * Each ring is a circle drawn flat, then tilted (scaleY), then turned about the
 * view axis (rotate): three numbers per ring. A workflow state never sets a
 * pose directly; it sets what every channel is drawn towards, and critically
 * damped springs carry the rings there. A state change therefore never resets
 * an angle or a phase — the character turns into its next pose from wherever
 * it happens to be.
 *
 *   idle      calm open pose, a few degrees of sway (neutral lifecycle states)
 *   planning  rings explore: each drifts on its own axis at its own pace
 *   hold      rings fan just short of alignment and stay there (awaiting approval)
 *   applying  rings fall into one plane and turn together
 *   verified  aligned and level, at rest
 *   blocked   rings pulled apart and off centre, at rest
 */
import type { GimbalPresentation } from "./gimbal-state";

export const IDLE = 0;
export const PLANNING = 1;
export const HOLD = 2;
export const APPLYING = 3;
export const VERIFIED = 4;
export const BLOCKED = 5;

export function gimbalMode(state: GimbalPresentation): number {
  switch (state) {
    case "planning":
      return PLANNING;
    case "awaiting_approval":
      return HOLD;
    case "applying":
      return APPLYING;
    case "verified":
      return VERIFIED;
    case "blocked":
      return BLOCKED;
    default:
      // ready · plan_complete · completed · simulation_complete · cancelled
      return IDLE;
  }
}

/** Modes whose targets do not move: the loop can stop once the springs have landed. */
export function gimbalModeSettles(mode: number): boolean {
  return mode === HOLD || mode === VERIFIED || mode === BLOCKED;
}

/** Long enough for the slowest spring below to land within a hundredth of a degree. */
export const SETTLE_MS = 4500;

/** Applying and Blocked keep their composure: fewer blinks, never a double. */
export function gimbalBlinkRestrained(mode: number): boolean {
  return mode === APPLYING || mode === BLOCKED;
}

interface RestPose {
  /** rotation of each ring's tilt axis, degrees (inner, middle, outer) */
  rot: number[];
  /** how open each ring is: 1 is face-on, towards 0 is edge-on */
  tilt: number[];
  /** where each ring's inlay sits along the ring, degrees */
  spin: number[];
  /** aperture openness */
  open: number;
  /** 1 pulls the rings off centre */
  sep: number;
}

/** The static pose of every mode: used as-is for `still` and reduced motion. */
const REST: RestPose[] = [
  /* idle     */ { rot: [28, -40, 12], tilt: [0.74, 0.56, 0.8], spin: [-150, 35, -60], open: 1, sep: 0 },
  /* planning */ { rot: [48, -58, 8], tilt: [0.62, 0.44, 0.7], spin: [200, 70, -40], open: 0.88, sep: 0 },
  /* hold     */ { rot: [18, 24, 30], tilt: [0.62, 0.6, 0.58], spin: [-38, -38, -38], open: 1, sep: 0 },
  /* applying */ { rot: [-28, -28, -28], tilt: [0.58, 0.58, 0.58], spin: [-35, -35, -35], open: 0.74, sep: 0 },
  /* verified */ { rot: [0, 0, 0], tilt: [0.58, 0.58, 0.58], spin: [-35, -35, -35], open: 0.94, sep: 0 },
  /* blocked  */ { rot: [78, 12, -36], tilt: [0.3, 0.52, 0.74], spin: [150, 20, -110], open: 0.8, sep: 1 },
];

/* planning: independent drift, degrees per second */
const DRIFT_ROT = [16, -11, 7];
const DRIFT_SPIN = [26, -18, 12];
const EXPLORE_TILT = [0.6, 0.58, 0.62];
const EXPLORE_AMP = [0.22, 0.2, 0.16];
/* incommensurate, so the three rings never repeat a short figure */
const EXPLORE_FREQ = [0.53, 0.41, 0.31];
/* applying: one shared rate for all rings, degrees per second */
const APPLY_ROT = 30;
const APPLY_SPIN = 72;
/** seconds for one breath of the planning glow */
const BREATH_PERIOD = 3.4;

/* spring stiffness (rad/s), critically damped */
const W_ROT = 2.2;
const W_TRACK = 2.6;
const W_TILT = 2.2;
const W_SPIN = 2.2;
const W_SEP = 3;
const W_OPEN = 6;
const W_BREATH = 4;
const W_GAZE = 2.5;

export interface GimbalSim {
  mode: number;
  /** seconds of motion so far */
  t: number;
  /** per-instance phase, so two characters never move in step */
  seed: number;
  rot: number[];
  rotV: number[];
  tilt: number[];
  tiltV: number[];
  spin: number[];
  spinV: number[];
  /** the shared angles the rings follow while applying */
  lead: number;
  leadV: number;
  leadSpin: number;
  leadSpinV: number;
  sep: number;
  sepV: number;
  open: number;
  openV: number;
  /** -1…1, the planning glow's breath; 0 is the steady level */
  breath: number;
  breathV: number;
  /** -1…1 aperture glance */
  gazeX: number;
  gazeXV: number;
  gazeY: number;
  gazeYV: number;
}

/** The static pose for a mode, with nothing in motion. */
export function restSim(mode: number, seed: number): GimbalSim {
  const rest = REST[mode];
  return {
    mode,
    t: 0,
    seed,
    rot: [...rest.rot],
    rotV: [0, 0, 0],
    tilt: [...rest.tilt],
    tiltV: [0, 0, 0],
    spin: [...rest.spin],
    spinV: [0, 0, 0],
    lead: rest.rot[2],
    leadV: 0,
    leadSpin: rest.spin[2],
    leadSpinV: 0,
    sep: rest.sep,
    sepV: 0,
    open: rest.open,
    openV: 0,
    breath: 0,
    breathV: 0,
    gazeX: 0,
    gazeXV: 0,
    gazeY: 0,
    gazeYV: 0,
  };
}

/* Exact critically damped spring step: stable for any frame time. */
function springX(x: number, v: number, goal: number, w: number, dt: number): number {
  "worklet";
  const d = x - goal;
  return goal + (d + (v + w * d) * dt) * Math.exp(-w * dt);
}

function springV(x: number, v: number, goal: number, w: number, dt: number): number {
  "worklet";
  const d = x - goal;
  return (v - (v + w * d) * w * dt) * Math.exp(-w * dt);
}

/** Advances the pose by `dt` seconds towards what `mode` asks for. */
export function stepSim(s: GimbalSim, dt: number, mode: number): GimbalSim {
  "worklet";
  const t = s.t + dt;
  const rest = REST[mode];

  let lead = s.lead;
  let leadV = s.leadV;
  let leadSpin = s.leadSpin;
  let leadSpinV = s.leadSpinV;
  if (mode === APPLYING) {
    if (s.mode !== APPLYING) {
      // The outer ring keeps its course; the inner rings come to it.
      lead = s.rot[2];
      leadV = s.rotV[2];
      leadSpin = s.spin[2];
      leadSpinV = s.spinV[2];
    }
    const gain = 1 - Math.exp(-dt / 0.7);
    leadV += (APPLY_ROT - leadV) * gain;
    lead += leadV * dt;
    leadSpinV += (APPLY_SPIN - leadSpinV) * gain;
    leadSpin += leadSpinV * dt;
  }

  const rot = [0, 0, 0];
  const rotV = [0, 0, 0];
  const tilt = [0, 0, 0];
  const tiltV = [0, 0, 0];
  const spin = [0, 0, 0];
  const spinV = [0, 0, 0];

  for (let i = 0; i < 3; i++) {
    if (mode === PLANNING) {
      // Velocity, not position: each ring wanders at its own varying pace.
      const gain = 1 - Math.exp(-dt / 0.9);
      const wantRot = DRIFT_ROT[i] * (1 + 0.35 * Math.sin(t * 0.37 + i * 1.9 + s.seed));
      rotV[i] = s.rotV[i] + (wantRot - s.rotV[i]) * gain;
      rot[i] = s.rot[i] + rotV[i] * dt;
      spinV[i] = s.spinV[i] + (DRIFT_SPIN[i] - s.spinV[i]) * gain;
      spin[i] = s.spin[i] + spinV[i] * dt;
    } else {
      let rotGoal = mode === APPLYING ? lead : rest.rot[i];
      if (mode === IDLE) rotGoal += 3 * Math.sin(t * 0.31 + i * 2.1 + s.seed);
      // An ellipse looks the same after half a turn: take the nearest way round…
      const halfTurns = Math.round((s.rot[i] - rotGoal) / 180);
      rotGoal += halfTurns * 180;
      const w = mode === APPLYING ? W_TRACK : W_ROT;
      rot[i] = springX(s.rot[i], s.rotV[i], rotGoal, w, dt);
      rotV[i] = springV(s.rot[i], s.rotV[i], rotGoal, w, dt);

      // …and move the inlay half a turn with it, so it lands where the pose puts it.
      let spinGoal = (mode === APPLYING ? leadSpin : rest.spin[i]) + (halfTurns % 2 !== 0 ? 180 : 0);
      spinGoal += Math.round((s.spin[i] - spinGoal) / 360) * 360;
      spin[i] = springX(s.spin[i], s.spinV[i], spinGoal, W_SPIN, dt);
      spinV[i] = springV(s.spin[i], s.spinV[i], spinGoal, W_SPIN, dt);
    }

    let tiltGoal = rest.tilt[i];
    if (mode === PLANNING) tiltGoal = EXPLORE_TILT[i] + EXPLORE_AMP[i] * Math.sin(t * EXPLORE_FREQ[i] + s.seed * (i + 1));
    else if (mode === IDLE) tiltGoal += 0.03 * Math.sin(t * 0.23 + i * 1.7 + s.seed);
    else if (mode === APPLYING) tiltGoal += 0.04 * Math.sin(t * 0.9);
    tilt[i] = Math.min(1, Math.max(0.2, springX(s.tilt[i], s.tiltV[i], tiltGoal, W_TILT, dt)));
    tiltV[i] = springV(s.tilt[i], s.tiltV[i], tiltGoal, W_TILT, dt);
  }

  const planning = mode === PLANNING;
  const breathGoal = planning ? Math.sin((t * 2 * Math.PI) / BREATH_PERIOD) : 0;
  const gazeXGoal = planning ? 0.8 * Math.sin(t * 0.47 + s.seed) : 0;
  const gazeYGoal = planning ? 0.5 * Math.sin(t * 0.61 + 1.3 + s.seed) : 0;

  return {
    mode,
    t,
    seed: s.seed,
    rot,
    rotV,
    tilt,
    tiltV,
    spin,
    spinV,
    lead,
    leadV,
    leadSpin,
    leadSpinV,
    sep: springX(s.sep, s.sepV, rest.sep, W_SEP, dt),
    sepV: springV(s.sep, s.sepV, rest.sep, W_SEP, dt),
    open: springX(s.open, s.openV, rest.open, W_OPEN, dt),
    openV: springV(s.open, s.openV, rest.open, W_OPEN, dt),
    breath: springX(s.breath, s.breathV, breathGoal, W_BREATH, dt),
    breathV: springV(s.breath, s.breathV, breathGoal, W_BREATH, dt),
    gazeX: springX(s.gazeX, s.gazeXV, gazeXGoal, W_GAZE, dt),
    gazeXV: springV(s.gazeX, s.gazeXV, gazeXGoal, W_GAZE, dt),
    gazeY: springX(s.gazeY, s.gazeYV, gazeYGoal, W_GAZE, dt),
    gazeYV: springV(s.gazeY, s.gazeYV, gazeYGoal, W_GAZE, dt),
  };
}

/** A rotate transform value without exponent notation, which some parsers reject. */
export function degrees(value: number): string {
  "worklet";
  return `${Math.round(value * 100) / 100}deg`;
}

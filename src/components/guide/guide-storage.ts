/**
 * Tour progress persistence (54, 55, 56).
 *
 * Progress is device-local client state: one localStorage entry per person and
 * workspace, `zenith:tour:v1:<userId>:<workspaceId>`. In demo mode there is no
 * signed-in user, so the key is the workspace alone (`zenith:tour:v1:<workspaceId>`)
 * — everyone sharing that browser shares it, which is what a demo wants.
 *
 * `tour.saveState` (src/lib/stubs/tour.ts) is the account-preference contract
 * that would let progress follow the person across devices. It changes nothing
 * today; it is called best-effort after the local write, never awaited, never
 * surfaced. Every storage access is wrapped: a private window, a full quota or
 * a disabled store simply means the tour may be offered again.
 */
import { tour, type TourId, type TourProgress } from "@/lib/stubs/tour";

/** Every tour the engine remembers. "access" (54 s3) is the viewer-without-projects card. */
export type GuideTourKey = TourId | "access";
export type GuideState = Record<GuideTourKey, TourProgress>;

const KEYS: readonly GuideTourKey[] = ["workspace", "projects", "canvas", "tips", "access"];
const STATUSES: readonly TourProgress["status"][] = ["not_started", "in_progress", "skipped", "done"];
const STUB_TOURS: readonly TourId[] = ["workspace", "projects", "canvas", "tips"];
const MAX_STEP = 50;
const MAX_DISMISSED = 100;

/** The same shape `tour.state` resolves to, plus the access card. */
export function defaultGuideState(): GuideState {
  return {
    workspace: { status: "not_started", step: 0 },
    projects: { status: "not_started", step: 0 },
    canvas: { status: "not_started", step: 0 },
    tips: { status: "not_started", step: 0, dismissed: [] },
    access: { status: "not_started", step: 0 },
  };
}

export function tourStorageKey(workspaceId: string, userId?: string | null): string {
  const ws = encodeURIComponent(workspaceId);
  return userId ? `zenith:tour:v1:${encodeURIComponent(userId)}:${ws}` : `zenith:tour:v1:${ws}`;
}

function parseProgress(value: unknown, fallback: TourProgress): TourProgress {
  if (!value || typeof value !== "object") return { ...fallback };
  const v = value as Record<string, unknown>;
  const status = STATUSES.includes(v.status as TourProgress["status"])
    ? (v.status as TourProgress["status"])
    : fallback.status;
  const step =
    typeof v.step === "number" && Number.isInteger(v.step) && v.step >= 0 && v.step <= MAX_STEP ? v.step : 0;
  const out: TourProgress = { status, step };
  if (Array.isArray(v.dismissed)) {
    out.dismissed = [
      ...new Set(v.dismissed.filter((d): d is string => typeof d === "string" && d.length > 0 && d.length <= 80)),
    ].slice(0, MAX_DISMISSED);
  } else if (fallback.dismissed) {
    out.dismissed = [];
  }
  return out;
}

/** Allowlist fields; anything malformed falls back to "not started". Pure. */
export function parseGuideState(raw: string | null | undefined): GuideState {
  const base = defaultGuideState();
  if (!raw) return base;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!data || typeof data !== "object" || (data as { v?: unknown }).v !== 1) return base;
  const tours = (data as { tours?: unknown }).tours;
  if (!tours || typeof tours !== "object") return base;
  for (const key of KEYS) base[key] = parseProgress((tours as Record<string, unknown>)[key], base[key]);
  return base;
}

export function serializeGuideState(state: GuideState): string {
  const tours: Partial<GuideState> = {};
  for (const key of KEYS) tours[key] = state[key];
  return JSON.stringify({ v: 1, tours });
}

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readGuideState(key: string, storage: Storage | null = store()): GuideState {
  try {
    return parseGuideState(storage?.getItem(key));
  } catch {
    return defaultGuideState();
  }
}

/** Returns false when the browser would not store it (the tour then may be offered again). */
export function writeGuideState(key: string, state: GuideState, storage: Storage | null = store()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, serializeGuideState(state));
    return true;
  } catch {
    return false;
  }
}

/** A new state with `patch` merged into one tour. Pure. */
export function patchGuideState(state: GuideState, id: GuideTourKey, patch: Partial<TourProgress>): GuideState {
  return { ...state, [id]: parseProgress({ ...state[id], ...patch }, state[id]) };
}

/**
 * localStorage first, then the account-preference stub, best-effort. The stub
 * changes nothing and answers "not available"; that is expected and ignored.
 */
export function persistGuideProgress(
  key: string,
  state: GuideState,
  id: GuideTourKey,
  identity: { workspaceId: string; userId?: string | null },
  storage: Storage | null = store()
): boolean {
  const ok = writeGuideState(key, state, storage);
  if ((STUB_TOURS as readonly string[]).includes(id)) {
    try {
      void tour
        .saveState(identity.workspaceId, identity.userId ?? "", id as TourId, state[id])
        .catch(() => undefined);
    } catch {
      /* best-effort */
    }
  }
  return ok;
}

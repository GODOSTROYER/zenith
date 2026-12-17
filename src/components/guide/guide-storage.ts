/** Device-local cache and demo fallback. Signed-in accounts also sync their own workspace progress. */
import { api, ApiError } from "@/lib/client/api";
import { GUIDE_KEYS, defaultGuideState, guideProgress, parseGuidePreferences, type GuidePreferences, type GuideState, type GuideTourKey, type TourProgress } from "@/lib/guide/progress";
export { defaultGuideState, type GuideState, type GuideTourKey } from "@/lib/guide/progress";

const KEYS = GUIDE_KEYS;
export function tourStorageKey(workspaceId: string, userId?: string | null): string {
  const ws = encodeURIComponent(workspaceId);
  return userId ? `zenith:tour:v1:${encodeURIComponent(userId)}:${ws}` : `zenith:tour:v1:${ws}`;
}

function parseProgress(value: unknown, fallback: TourProgress): TourProgress {
  const p = guideProgress.safeParse(value);
  return p.success ? p.data : { ...fallback };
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

/** Server wins where present; older device progress is retained for an unsynced tour. */
export function mergeGuideProgress(local: GuideState, account: GuidePreferences): GuideState {
  return { ...local, ...account };
}

export async function readAccountGuide(workspaceId: string, signal: AbortSignal): Promise<GuidePreferences> {
  const result = await api<{ progress: GuidePreferences }>("/api/account/guide?workspaceId="+encodeURIComponent(workspaceId),{ signal });
  return parseGuidePreferences(result.progress);
}

const queues = new Map<string, Promise<boolean>>();

/** Queue by identity within one tab, so fast Next/Skip cannot rewind on the network. */
export function saveAccountGuide(key: string, workspaceId: string, id: GuideTourKey, progress: TourProgress, onlyIfMissing?: true): Promise<boolean> {
  const next = (queues.get(key) ?? Promise.resolve(true)).then(async () => {
    for (let retries = 0; retries < 2; retries++) {
      try {
        await api("/api/account/guide", { method: "PATCH", body: JSON.stringify({ workspaceId, tour: id, progress, onlyIfMissing }), signal: AbortSignal.timeout(5500) });
        return true;
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) return false;
      }
    }
    return false;
  });
  queues.set(key, next);
  void next.finally(() => { if (queues.get(key) === next) queues.delete(key); });
  return next;
}

import { db, flushPendingAsync, save } from "@/lib/db/store";
import { joinedGuideProgress, parseGuidePreferences, type GuidePreferences, type GuideTourKey, type TourProgress } from "./progress";

/**
 * Versioned cosmetic preferences in the durable Product A store, never in
 * bootstrap or any whole-install settings DTO. File and Postgres use the same
 * adapter; Postgres reports a version conflict rather than losing a concurrent save.
 */
const prefix = (userId: string) => "account-guide:v1:" + encodeURIComponent(userId) + ":";
const key = (userId: string, workspaceId: string) => prefix(userId) + encodeURIComponent(workspaceId);

export function readGuidePreferences(userId: string, workspaceId: string): GuidePreferences {
  return parseGuidePreferences(db().settings[key(userId, workspaceId)]);
}

export async function saveGuidePreference(userId: string, workspaceId: string, tour: GuideTourKey, progress: TourProgress, onlyIfMissing = false) {
  const name = key(userId, workspaceId);
  const old = readGuidePreferences(userId, workspaceId);
  if (onlyIfMissing && old[tour]) return old;
  const next = { ...old, [tour]: joinedGuideProgress(old[tour], progress) };
  if (JSON.stringify(next) === JSON.stringify(old)) return old;
  db().settings[name] = next;
  save();
  await flushPendingAsync();
  return next;
}

/** Called only after account deletion has removed the caller's identity. */
export function removeGuidePreferences(settings: Record<string, unknown>, userId: string): void {
  const start = prefix(userId);
  for (const k of Object.keys(settings)) if (k.startsWith(start)) delete settings[k];
}

import { z } from "zod";

/** Shared, allowlisted account and browser preference format. No project or environment data. */
export const GUIDE_KEYS = ["workspace", "projects", "canvas", "tips", "access"] as const;
export const guideKey = z.enum(GUIDE_KEYS);
export type GuideTourKey = z.infer<typeof guideKey>;
const statuses = ["not_started", "in_progress", "skipped", "done"] as const;
export const guideProgress = z.object({
  status: z.enum(statuses),
  step: z.number().int().min(0).max(50),
  dismissed: z.array(z.string().min(1).max(80)).max(100).optional(),
}).strict();
export type TourProgress = z.infer<typeof guideProgress>;
export type GuideState = Record<GuideTourKey, TourProgress>;
export type GuidePreferences = Partial<GuideState>;

export function defaultGuideState(): GuideState {
  return {
    workspace: { status: "not_started", step: 0 },
    projects: { status: "not_started", step: 0 },
    canvas: { status: "not_started", step: 0 },
    tips: { status: "not_started", step: 0, dismissed: [] },
    access: { status: "not_started", step: 0 },
  };
}

/** Project settings, roles and other account state cannot be written through this format. */
export function parseGuidePreferences(value: unknown): GuidePreferences {
  const out: GuidePreferences = {};
  if (!value || typeof value !== "object") return out;
  for (const k of GUIDE_KEYS) {
    if (!Object.hasOwn(value, k)) continue;
    const result = guideProgress.safeParse((value as Record<string, unknown>)[k]);
    if (result.success) out[k] = result.data;
  }
  return out;
}

import { z } from "zod";

/** Shared, allowlisted account and browser preference format. No project or environment data. */
export const GUIDE_KEYS = ["workspace", "projects", "canvas", "tips", "access"] as const;
export const guideKey = z.enum(GUIDE_KEYS);
export type GuideTourKey = z.infer<typeof guideKey>;
export const GUIDE_TIP_IDS = ["new-project-name","first-service","review-estimate"] as const;
const safeTip = (s:string) => (GUIDE_TIP_IDS as readonly string[]).includes(s);
const statuses = ["not_started", "in_progress", "skipped", "done"] as const;
export const guideProgress = z.object({
  status: z.enum(statuses),
  step: z.number().int().min(0).max(50),
  dismissed: z.array(z.string().max(80).refine(safeTip)).max(3).optional(),
}).strict();
export type TourProgress = z.infer<typeof guideProgress>;
export type GuideState = Record<GuideTourKey, TourProgress>;
export type GuidePreferences = Partial<GuideState>;

/** Prune obsolete legacy tip ids, without resurrecting a tour that was already closed. */
export function storedGuideProgress(value:unknown):TourProgress|undefined {
  if(!value || typeof value!=="object" || Array.isArray(value))return;
  const v=value as Record<string,unknown>;
  const p=guideProgress.safeParse({status:v.status,step:v.step,...(Array.isArray(v.dismissed)?{
    dismissed:GUIDE_TIP_IDS.filter(k=>(v.dismissed as unknown[]).slice(0,80).includes(k))
  }:{})});
  return p.success?p.data:undefined;
}
const rank = {not_started:0,in_progress:1,skipped:2,done:3} as const;
/** Commutative + idempotent per-tour merge. A delayed Next/read/cross-device write cannot revive a terminal tour.
 * Explicit replay is transient: it remains available even after durable Skip or Finish. */
export function joinedGuideProgress(a:TourProgress|undefined,b:TourProgress):TourProgress {
  const current=a??{status:"not_started",step:0};
  return {status:rank[current.status]>=rank[b.status]?current.status:b.status,step:Math.max(current.step,b.step),
    ...(current.dismissed||b.dismissed?{dismissed:GUIDE_TIP_IDS.filter(k=>current.dismissed?.includes(k)||b.dismissed?.includes(k))}:{})};
}
export function coversGuideProgress(actual:TourProgress,desired:TourProgress):boolean {
  return rank[actual.status]>=rank[desired.status] && actual.step>=desired.step &&
    (desired.dismissed??[]).every(k=>actual.dismissed?.includes(k));
}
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
    const result = storedGuideProgress((value as Record<string, unknown>)[k]);
    if (result) out[k] = result;
  }
  return out;
}

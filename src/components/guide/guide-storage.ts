/** Device-local cache and demo fallback. Signed-in accounts also sync their own workspace progress. */
import { ApiError } from "@/lib/client/api";
import { GUIDE_KEYS, coversGuideProgress, defaultGuideState, guideProgress, joinedGuideProgress, parseGuidePreferences, storedGuideProgress, type GuidePreferences, type GuideState, type GuideTourKey, type TourProgress } from "@/lib/guide/progress";
export { defaultGuideState, type GuideState, type GuideTourKey } from "@/lib/guide/progress";

const KEYS = GUIDE_KEYS;
export function tourStorageKey(workspaceId: string, userId?: string | null): string {
  const ws = encodeURIComponent(workspaceId);
  return userId ? `zenith:tour:v1:${encodeURIComponent(userId)}:${ws}` : `zenith:tour:v1:${ws}`;
}

function parseProgress(value: unknown, fallback: TourProgress): TourProgress {
  return storedGuideProgress(value) ?? { ...fallback };
}

/** Allowlist fields; anything malformed falls back to "not started". Pure. */
export function parseGuideState(raw: string | null | undefined): GuideState {
  const base = defaultGuideState();
  if (!raw || raw.length>8192) return base;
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

/** Merge all witnessed cosmetic progress: lower steps, missing and in-progress reads cannot resurrect a local Skip/Finish. */
export function mergeGuideProgress(local:GuideState,account:GuidePreferences):GuideState{
  const result={...local};for(const t of KEYS)if(account[t])result[t]=joinedGuideProgress(result[t],account[t]!);return result;
}
export type GuideSyncScope={workspaceId:string;userId:string|null;role:"admin"|"editor"|"viewer"};
export interface GuideIntent {intentId:string;progress:TourProgress}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const optionalStorage=store;
export function validSyncScope(s:GuideSyncScope|null):s is GuideSyncScope{
  const ok=(v:unknown)=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
  return !!s&&ok(s.workspaceId)&&(s.userId===null||ok(s.userId))&&["admin","editor","viewer"].includes(s.role);
}
/** One intent and one acknowledgement slot per (subject,workspace,tour). Never remove the shared pending slot on ACK:
 * another tab can have written a newer id. A stale ACK cannot match it and a duplicate replay is idempotent. */
export class GuideOutbox {
  private fallback=new Map<GuideTourKey,GuideIntent>();
  constructor(readonly base:string,private readonly storage:Storage|null){}
  private slot(t:GuideTourKey,k:"pending"|"ack"){return this.base+":sync-v3:"+t+":"+k;}
  readHeld():boolean{try{return this.storage?.getItem(this.base+":sync-v3:scope-hold")==="1";}catch{return false;}}
  setHeld(held:boolean){try{const k=this.base+":sync-v3:scope-hold";if(held)this.storage?.setItem(k,"1");else this.storage?.removeItem(k);}catch{/* scoped in-memory gate also holds */}}
  current(t:GuideTourKey):GuideIntent|undefined{
    const memory=this.fallback.get(t);if(memory)return memory;
    try{
      const text=this.storage?.getItem(this.slot(t,"pending")); if(!text||text.length>850)return;
      const raw=JSON.parse(text);const p=guideProgress.safeParse(raw?.progress);
      if(typeof raw?.intentId!=="string"||!uuid.test(raw.intentId)||!p.success||this.storage?.getItem(this.slot(t,"ack"))===raw.intentId)return;
      return {intentId:raw.intentId,progress:p.data};
    }catch{return;}
  }
  put(t:GuideTourKey,progress:TourProgress){
    const intent={intentId:crypto.randomUUID(),progress:joinedGuideProgress(this.current(t)?.progress,progress)};
    try{if(!this.storage)throw Error();this.storage.setItem(this.slot(t,"pending"),JSON.stringify(intent));this.fallback.delete(t);}
    catch{this.fallback.set(t,intent);}
    return intent;
  }
  ack(t:GuideTourKey,intent:GuideIntent){
    if(this.current(t)?.intentId!==intent.intentId)return;
    if(this.fallback.get(t)?.intentId===intent.intentId){this.fallback.delete(t);return;}
    try{this.storage?.setItem(this.slot(t,"ack"),intent.intentId);}catch{/* persisted pending state may replay; never report durable ack */}
  }
  overlay(state:GuideState){const next={...state};for(const t of KEYS){const i=this.current(t);if(i)next[t]=joinedGuideProgress(next[t],i.progress);}return next;}
  hasPending(){return KEYS.some(t=>!!this.current(t));}
}
function checkedWire(raw:unknown,s:GuideSyncScope):GuidePreferences{
  const obj=raw as Record<string,unknown>|null;
  if(!obj||obj.workspaceId!==s.workspaceId||obj.principalId!==s.userId)throw new ApiError("Guide scope unavailable.",409);
  if(!obj.progress||typeof obj.progress!=="object"||Array.isArray(obj.progress))throw Error("Guide response unavailable.");
  for(const [k,v] of Object.entries(obj.progress as Record<string,unknown>))if(!(KEYS as readonly string[]).includes(k)||!guideProgress.safeParse(v).success)throw Error("Guide reply unavailable.");
  return parseGuidePreferences(obj.progress);
}
/** Check the HTTP status *before* the body: a stalled denial body must never downgrade known scope loss to offline. */
async function guideRequest(path:string,init:RequestInit):Promise<unknown>{
  const r=await fetch(path,{...init,cache:"no-store",credentials:"same-origin",headers:{"content-type":"application/json"}});
  if(!r.ok)throw new ApiError("Guide preferences unavailable.",r.status);
  const len=r.headers.get("content-length");if(len&&Number(len)>8192)throw Error("Guide response is too large.");
  return r.json();
}
export async function readAccountGuide(scope:GuideSyncScope,signal:AbortSignal){
  if(!scope.userId)throw Error("An account is required.");
  const q=new URLSearchParams({workspaceId:scope.workspaceId,expectedPrincipalId:scope.userId});
  const r=await guideRequest("/api/account/guide?"+q,{signal});
  signal.throwIfAborted();return checkedWire(r,scope);
}
export async function writeAccountGuide(scope:GuideSyncScope,tour:GuideTourKey,intent:GuideIntent,signal:AbortSignal){
  if(!scope.userId)throw Error("An account is required.");
  const r=await guideRequest("/api/account/guide",{method:"PATCH",signal,
    body:JSON.stringify({workspaceId:scope.workspaceId,expectedPrincipalId:scope.userId,tour,progress:intent.progress,intentId:intent.intentId})});
  signal.throwIfAborted();const account=checkedWire(r,scope);
  const receipt=r as Record<string,unknown>;
  if(receipt.intentId!==intent.intentId||receipt.tour!==tour||!account[tour]||!coversGuideProgress(account[tour]!,intent.progress))throw Error("The exact change was not acknowledged.");
  return account;
}

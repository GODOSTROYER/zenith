import type { SourcePlanEnvVar } from "@/lib/analysis/summary";
import type { AnyManifest } from "@/lib/domain/types";
import { bindingEnv } from "@/lib/domain/binding-alias";
import { v1View } from "@/lib/resources/upgrade";

export type ConfigurationStatus = "Not staged" | "Secret reference staged" | "Binding staged" | "Value staged"
  | "Empty draft value" | "Use a secret reference" | "Conflicting sources" | "Other app" | "Not checked";
export interface ImportEnvironmentRow { name: string; classification: SourcePlanEnvVar["classification"]; status: ConfigurationStatus }
export interface ImportEnvironmentProjection {
  state: "ready" | "checking" | "unavailable";
  /** Present only when the currently authorized project's exact draft service exists. */
  serviceId?: string;
  otherAppCount?: number;
  rows: ImportEnvironmentRow[];
}

/** Same deterministic key as the idempotent server action. An ID is not a grant. */
export async function draftImportServiceId(identity: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return "git-" + Array.from(new Uint8Array(bytes).slice(0, 16), b => b.toString(16).padStart(2, "0")).join("");
}

function uniqueNames(vars: readonly SourcePlanEnvVar[]) {
  const byName = new Map<string, SourcePlanEnvVar>();
  for (const v of vars) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(v.name)) continue;
    const prev = byName.get(v.name);
    byName.set(v.name, {name:v.name, classification:prev?.classification==="secret" || v.classification==="secret" ? "secret":"config",
      roots: [...new Set([...(prev?.roots ?? []), ...v.roots])] });
  }
  return [...byName.values()].sort((a,b)=>a.name.localeCompare(b.name));
}

/** Older/failed reads cannot prove absence. Does not need or accept an unredacted client manifest. */
export function unknownImportConfiguration(vars: readonly SourcePlanEnvVar[], root?: string): ImportEnvironmentProjection {
  return { state:"unavailable", rows:uniqueNames(vars).map(v=>({name:v.name,classification:v.classification,
    status: root !== undefined && !v.roots.includes(root) ? "Other app" : "Not checked"})) };
}

/** Used only on the server for a selected app. NEVER return env values, references, aliases' values,
 * working manifest, provider verification, or names disclosed only by a sibling service.
 * Collisions must not be disguised as a safe staged reference. */
export function projectImportConfiguration(vars: readonly SourcePlanEnvVar[], root: string | undefined,
  manifest: AnyManifest | undefined, serviceId: string | undefined): ImportEnvironmentProjection {
  if (!manifest || !serviceId || root === undefined) return unknownImportConfiguration(vars,root);
  const m = v1View(manifest);
  const service=m.services.find(s=>s.id===serviceId);
  const injected=new Map<string,number>();
  if (service) for (const b of m.bindings.filter(b=>b.from===service.id)) for (const {key} of bindingEnv(m,b))
    injected.set(key,(injected.get(key) ?? 0)+1);
  const rows = uniqueNames(vars).map((v): ImportEnvironmentRow=>{
    const entries=service?.env.filter(entry=>entry.key===v.name) ?? [];
    const bound=injected.get(v.name) ?? 0;
    let status: ConfigurationStatus;
    if (!v.roots.includes(root)) status="Other app";
    else if (entries.length+bound>1 || entries.some(e=>e.value!==undefined && e.secretRef!==undefined)) status="Conflicting sources";
    else if (bound) status="Binding staged";
    else if (!entries.length) status="Not staged";
    else {
      const e=entries[0];
      if (typeof e.secretRef==="string" && e.secretRef.trim()!=="") status="Secret reference staged";
      else if (e.value===undefined || e.value==="") status="Empty draft value";
      else status=v.classification==="secret" ? "Use a secret reference" : "Value staged";
    }
    return {name:v.name,classification:v.classification,status};
  });
  return {state:"ready", ...(service ? {serviceId:service.id}:{}), rows};
}

export function configurationSummary(projection: ImportEnvironmentProjection) {
  if (projection.state==="checking") return "Checking draft";
  const count=(pred:(s:ConfigurationStatus)=>boolean) => projection.rows.filter(row=>pred(row.status)).length;
  const notStaged=count(s=>s==="Not staged"), attention=count(s=>["Conflicting sources","Use a secret reference","Empty draft value"].includes(s));
  const unverified=count(s=>s==="Not checked" || s==="Other app");
  const unchecked=unverified+(projection.otherAppCount ?? 0), staged=projection.rows.length-notStaged-attention-unverified;
  return [attention && attention+(attention===1 ? " needs attention":" need attention"),notStaged && notStaged+" not staged",unchecked && unchecked+" not checked",staged && staged+" staged"].filter(Boolean).join(" · ") || (projection.state==="unavailable" ? "Not checked":"None detected");
}

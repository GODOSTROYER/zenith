import type { AnyManifest } from "@/lib/domain/types";
import { checkHealthPath } from "@/lib/domain/health-path";
import { safeImportHealthLabel } from "@/lib/view/import-health-label";
import { v1View } from "@/lib/resources/upgrade";
import type { SourceInspection } from "./inspect";
import { hasSelectedImportProof, type ImportReviewChecks } from "./import-review-checks";

export interface RuntimeSettingsEvidence {
  port?: number;
  /** A conventional relative route; custom/private routes are never echoed. */
  healthPath?: string;
  /** Configured or detected syntax, not a check that an endpoint responds. */
  hasHealthPath: boolean;
}
export interface ImportRuntimePreview {
  draftState: "new" | "existing" | "unknown";
  reason?: "staged-source-changed";
  detected?: RuntimeSettingsEvidence;
  draft?: RuntimeSettingsEvidence;
}
function settings(value: {port?:number; healthPath?:string}): RuntimeSettingsEvidence {
  const port=value.port;
  const health=typeof value.healthPath==="string" ? checkHealthPath(value.healthPath) : undefined;
  const healthLabel=health?.ok ? safeImportHealthLabel(health.value) : undefined;
  return {
    ...(typeof port==="number" && Number.isInteger(port) && port>=1 && port<=65535 ? {port} : {}),
    ...(healthLabel ? {healthPath:healthLabel} : {}),
    hasHealthPath:health?.ok === true,
  };
}

/** Authenticated GitHub-import route only. The selection and check have already
 * been bound to the authorized project/installation, app folder and manifest
 * snapshot. Never export settings from a whole manifest or mismatched draft. */
export function importRuntimePreview(
  input:SourceInspection, root:string|undefined, manifest:AnyManifest, serviceId:string|undefined, checks:ImportReviewChecks,
): ImportRuntimePreview {
  const unknown = {draftState:"unknown"} as const;
  if(!input.viaBinding || !input.bindingId || !serviceId || root===undefined || input.plan.needsAppChoice ||
    (input.plan.root!==undefined && input.plan.root!==root)) return unknown;
  const selected=input.selected ?? input.candidates.find(c=>c.root===root);
  if(!selected || selected.root!==root) return unknown;
  const web=input.plan.services.filter(s=>s.root===root && s.kind==="web");
  if(web.length!==1) return unknown;
  const detected=settings(web[0]);
  const stored = v1View(manifest).services.find(s=>s.id===serviceId);
  // A deterministic import ID alone doesn't prove the stored source is the same.
  // Publishing the reason does not expose the replaced service's configuration.
  if(!checks.draftChecked || (stored && (!checks.service || !input.buildSource))) {
    const mismatched=stored && !checks.service && hasSelectedImportProof(input,selected);
    return {draftState:"unknown",detected,...(mismatched ? {reason:"staged-source-changed" as const} : {})};
  }
  if(!stored) return {draftState:"new",detected};
  return {draftState:"existing",detected,draft:settings(stored)};
}

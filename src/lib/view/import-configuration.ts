import type { SourcePlanEnvVar } from "@/lib/analysis/summary";
import { bindingEnv } from "@/lib/domain/binding-alias";
import type { AnyManifest } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";

/** Mirror the server's deterministic key. A match identifies draft configuration,
 * not a deployed environment, a vault read, or a successful provider check. */
export async function draftImportServiceId(identity: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return "git-" + Array.from(new Uint8Array(bytes).slice(0, 16), b => b.toString(16).padStart(2, "0")).join("");
}

type Status = "Not in service draft" | "Secret reference staged" | "Binding staged" | "Value staged" | "Empty draft value" | "Use a secret reference" | "Not checked";

/** Return names/status only. Never return or request a variable value, command,
 * secret reference, preview credential, or configuration from a sibling service. */
export function importConfiguration(
  vars: readonly SourcePlanEnvVar[], root: string | undefined,
  manifest: AnyManifest | undefined, serviceId: string | undefined,
): { name: string; status: Status; classification: SourcePlanEnvVar["classification"] }[] {
  const m = manifest && v1View(manifest);
  const service = serviceId && m?.services.find(s => s.id === serviceId);
  const bindings = new Set(service && m ? m.bindings.filter(b => b.from === service.id).flatMap(b => bindingEnv(m,b).map(v => v.key)) : []);
  return vars.filter(v => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)).map(v => {
    let status: Status = "Not checked";
    if (m && (serviceId || m.services.length === 0) && root !== undefined && v.roots.includes(root)) {
      const entry = service ? service.env.find(e => e.key === v.name) : undefined;
      if (entry?.secretRef) status = "Secret reference staged";
      else if (bindings.has(v.name)) status = "Binding staged";
      else if (entry?.value !== undefined) status = v.classification === "secret" ? "Use a secret reference" : entry.value === "" ? "Empty draft value" : "Value staged";
      else status = "Not in service draft";
    }
    return { name: v.name, classification: v.classification, status };
  });
}

import type { Binding, Resource, Route, Service } from "./types";

type Application = {
  bindings: readonly Binding[];
  services: readonly Service[];
  resources: readonly Resource[];
  routes: readonly Route[];
  nodePlacement?: Readonly<Record<string,{provider: string}>>;
};

const URL_CAPABILITIES = new Set<Binding["capability"]>(["http", "sql", "cache", "queue_publish", "queue_consume"]);
const RESERVED = /^(?:ZENITH_|AWS_|AZURE_|GOOGLE_|KUBERNETES_|LD_|DYLD_|PATH$|HOME$|USER$|PORT$|HOSTNAME$|SHELL$|PWD$|ENV$|BASH_ENV$|TMPDIR$|NODE_OPTIONS$|NODE_PATH$|PYTHONPATH$|PYTHONHOME$|RUBYOPT$|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$)/;

/** A new name only, never a value, provider credential, or process override. */
export function validBindingAlias(value: string): boolean {
  return /^[A-Z][A-Z0-9_]{0,127}$/.test(value) && !RESERVED.test(value);
}

export function bindingUrlKey(manifest: Application, binding: Binding): string | undefined {
  if (!URL_CAPABILITIES.has(binding.capability)) return undefined;
  const target = manifest.services.find(s => s.id === binding.to) ?? manifest.resources.find(r => r.id === binding.to);
  return target ? target.name.replace(/-/g, "_").toUpperCase() + "_URL" : undefined;
}

/** Keep the override on the logical URL field (not target's name), so a
 * target rename does not rename the application's configured lookup key. */
export function effectiveBindingUrlKey(manifest: Application, binding: Binding): string | undefined {
  return binding.envAlias ?? bindingUrlKey(manifest, binding);
}

export function bindingAliasKind(manifest: Application, binding: Binding): "sql" | "http" | undefined {
  const consumer = manifest.services.find(s => s.id === binding.from);
  if (!consumer || consumer.ownership !== "managed" || !["web", "worker"].includes(consumer.kind)) return undefined;
  if (binding.capability === "sql" && manifest.resources.some(r=>r.id===binding.to && r.kind==="postgres" && r.ownership==="managed")) return "sql";
  if (binding.capability === "http" && manifest.services.some(s=>s.id===binding.to && s.ownership==="managed" && !!s.port && ["web", "worker"].includes(s.kind))) return "http";
  return undefined;
}

export function bindingAliasSupport(manifest: Application, binding: Binding, provider: string | undefined, awsExport = false): string | undefined {
  const kind = bindingAliasKind(manifest, binding);
  if (!kind) return "Aliases are supported for managed PostgreSQL URLs or HTTP connections between managed services with a port.";
  if (provider === "sandbox") return undefined;
  if (provider && manifest.nodePlacement) {
    const nodes = [...manifest.services, ...manifest.resources].filter(n=>n.id===binding.from || n.id===binding.to);
    if (nodes.some(n=>{ const place=manifest.nodePlacement?.[n.id]??manifest.nodePlacement?.[n.name]; return place && place.provider!==provider; }))
      return "Aliases are unavailable when this connection crosses provider placements.";
  }
  if (provider === "zenith") return undefined;
  if (provider === "aws" && awsExport) {
    if (kind === "sql") return undefined;
    const routes = new Set(manifest.routes.map(r=>r.id));
    if (manifest.bindings.some(b=>b.to===binding.to && b.capability==="http" && routes.has(b.from))) return undefined;
    return "The AWS Terraform export needs an existing route for an HTTP alias. It doesn't provide private service discovery.";
  }
  return "This provider's runtime does not emit this binding alias. Use a managed Zenith environment, AWS Terraform export, or Sandbox rehearsal.";
}

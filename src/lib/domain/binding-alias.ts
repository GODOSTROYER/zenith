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

export type NodeRef =
  | { type: "service"; node: Service }
  | { type: "resource"; node: Resource };

export function findNode(m: Application, nodeId: string): NodeRef | undefined {
  const s = m.services.find((s) => s.id === nodeId);
  if (s) return { type: "service", node: s };
  const r = m.resources.find((r) => r.id === nodeId);
  if (r) return { type: "resource", node: r };
  return undefined;
}

/** Env vars a binding injects into its `from` service. Deterministic. */
export function bindingEnv(m: Application, b: Binding): { key: string; from: string }[] {
  const target = findNode(m, b.to);
  if (!target) return [];
  const P = target.node.name.replace(/-/g, "_").toUpperCase();
  const key = (field: string) => field === "URL" && b.envAlias ? b.envAlias : `${P}_${field}`;
  switch (b.capability) {
    case "sql":
      return ["URL", "HOST", "PORT", "USER", "PASSWORD", "DATABASE"].map((k) => ({
        key: key(k),
        from: target.node.name,
      }));
    case "cache":
      return [{ key: key("URL"), from: target.node.name }];
    case "blob":
      return ["BUCKET", "ENDPOINT", "ACCESS_KEY", "SECRET_KEY"].map((k) => ({
        key: key(k),
        from: target.node.name,
      }));
    case "queue_publish":
    case "queue_consume":
      return [{ key: key("URL"), from: target.node.name }];
    case "smtp":
      return ["HOST", "PORT", "USER", "PASSWORD"].map((k) => ({
        key: key(k),
        from: target.node.name,
      }));
    case "http":
      return [{ key: key("URL"), from: target.node.name }];
  }
}

/** Guard a planned alias or the canonical name restored on clear. Includes
 * both secret/plain keys and names reserved by any sibling binding. */
export function bindingAliasCollision(m: Application, binding: Binding, alias: string): string | undefined {
  const service = m.services.find(s=>s.id===binding.from);
  if (service?.env.some(e=>e.key===alias)) return "A variable or secret on this service already uses that name.";
  const otherKeys = m.bindings.filter(b=>b.id!==binding.id && b.from===binding.from).flatMap(b=>bindingEnv(m,b).map(e=>e.key));
  const ownNonUrl = bindingEnv(m, {...binding, envAlias:undefined}).some(e=>!e.key.endsWith("_URL") && e.key===alias);
  if (otherKeys.includes(alias) || ownNonUrl) return "This service already receives that name from a connection.";
  return undefined;
}


/**
 * Binding (service connection) stubs — slice S6 (13 Service connections,
 * 18 linked variables), also S9 (53 switch connection keeps the key).
 *
 * Bindings, their note and capability, `system.bind` / `system.unbind` and the
 * injected env keys (`bindingEnv`: `<TARGET>_URL`, …) are real. Missing: a
 * connection test, and an alias so a consumer keeps `DATABASE_URL` whatever the
 * target is named. Network/protocol/port facts are a pure selector
 * (`src/lib/view`).
 */
import { readStub, writeStub } from "./define";

export interface BindingEnvKey {
  /** key Zenith injects today ("POSTGRES_URL") */
  injected: string;
  /** the name the consumer reads instead ("DATABASE_URL"), when aliased */
  alias?: string;
}

export interface BindingEnvAliases {
  bindingId: string;
  keys: BindingEnvKey[];
}

const test = writeStub<[environmentId: string, bindingId: string]>({
  id: "bindings.test",
  kind: "write",
  summary:
    "Check from inside the environment that the consumer can reach the target of a binding (resolve, connect, authenticate) and return { steps, ok, simulated }. Nothing exists for bindings; connection.check tests cloud accounts.",
  screens: ["13"],
  replaceWith: "none (connection.check in src/lib/actions/defs/connection.ts is for cloud accounts)",
  label: "Connection tests aren't available yet",
});

const envAliases = readStub(
  {
    id: "bindings.envAliases",
    kind: "read",
    summary:
      "The env keys a binding injects into its consumer and any alias the consumer reads them as (POSTGRES_URL → DATABASE_URL). Needs a manifest field `Binding.envAlias?` honoured by `bindingEnv` (src/lib/domain/graph.ts) and validation against hand-set keys.",
    screens: ["13", "18", "53"],
    replaceWith: "bindingEnv (src/lib/domain/graph.ts) — keys only, no aliases",
    label: "Example names — Zenith names these keys after the connected service today",
  },
  (_projectId: string, bindingId: string, hints: { targetName?: string } = {}): BindingEnvAliases => {
    const prefix = (hints.targetName ?? "postgres").toUpperCase().replace(/[^A-Z0-9]+/g, "_");
    return { bindingId, keys: [{ injected: `${prefix}_URL`, alias: "DATABASE_URL" }] };
  }
);

const setEnvAlias = writeStub<[projectId: string, bindingId: string, input: { injected: string; alias: string | null }]>({
  id: "bindings.setEnvAlias",
  kind: "write",
  summary: "Set or clear the alias a consumer reads an injected binding key as (manifest `Binding.envAlias`), via system.bind; refused when it collides with a hand-set variable.",
  screens: ["18", "53"],
  replaceWith: "system.bind (src/lib/actions/defs/system/bindings.ts) — needs the envAlias field",
  label: "Renaming connection variables isn't available yet",
});

export const bindings = { test, envAliases, setEnvAlias } as const;

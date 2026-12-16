/**
 * Cloud connection stubs — slice S3 (34 Cloud accounts, 46 Connection health).
 *
 * Connections, provider availability and per-connection checks are real. What
 * is missing is one health read that also lists providers with no connection
 * (Planned GCP/Azure), the deploy role name, and a single "reconnect" verb.
 * Keyless connections hold no session, so "Session expired" becomes "needs
 * attention" (setup map, open question 2).
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, minutesAgo, seeded } from "./example";

export type ConnectionState = "managed" | "ok" | "needs_attention" | "not_connected" | "planned";

export interface ConnectionHealthRow {
  /** absent for a provider with no connection */
  connectionId?: string;
  provider: "zenith" | "aws" | "gcp" | "azure" | "oci" | "kubernetes" | "sandbox" | "localstack";
  /** account label ("Kepler AWS") or provider name */
  label: string;
  /** provider availability as LIMITATIONS.md states it */
  availability: "available" | "preview" | "planned";
  state: ConnectionState;
  /** one sentence: "Verification failed — running services stay online." */
  detail: string;
}

export interface ConnectionHealth {
  checkedAt: string;
  accounts: ConnectionHealthRow[];
}

export interface ConnectionDetail {
  connectionId: string;
  provider: ConnectionHealthRow["provider"];
  label: string;
  /** masked account id: "•••• 4821" */
  accountMasked: string;
  state: ConnectionState;
  detail: string;
  /** deploy role name from the provider config ("ZenithDeploy"); absent when the provider has none */
  deployRole?: string;
  /** permission names the connection was granted */
  grantedPermissions: string[];
  checkedAt: string;
}

const health = readStub(
  {
    id: "connections.health",
    kind: "read",
    summary:
      "Health of every hosting option for a workspace in one read: each connection (provider, label, state managed / ok / needs attention) and each provider without one (not connected, or planned with availability). Includes when it was last checked. Composes listConnections, bootstrap providers and connection.check results.",
    screens: ["46", "34"],
    replaceWith: "listConnections (src/lib/connections/service.ts) + bootstrap providers + connection.check",
    label: "Example accounts — check each connection for its real status",
  },
  (_workspaceId: string, opts: { now?: string } = {}): ConnectionHealth => ({
    checkedAt: minutesAgo(opts.now ?? EXAMPLE_NOW, 3),
    accounts: [
      { provider: "zenith", label: "Zenith managed", availability: "available", state: "managed", detail: "Zenith checks account access before each deploy." },
      { connectionId: "conn-aws-kepler", provider: "aws", label: "Kepler AWS", availability: "preview", state: "needs_attention", detail: "Verification failed. Running services stay online." },
      { provider: "gcp", label: "Google Cloud", availability: "planned", state: "planned", detail: "Planned — not available for deploys." },
      { provider: "azure", label: "Microsoft Azure", availability: "planned", state: "planned", detail: "Planned — not available for deploys." },
    ],
  })
);

const detail = readStub(
  {
    id: "connections.detail",
    kind: "read",
    summary:
      "One connection for the health detail page: provider, label, masked account id, state and sentence, the deploy role name (expose `deployRoleArn`'s role name on ConnectionView.identity) and granted permissions.",
    screens: ["46"],
    replaceWith: "ConnectionView (src/lib/connections/service.ts) + AWS config deployRoleArn (src/lib/connections/schemas.ts)",
    label: "Example connection details",
  },
  (connectionId: string, opts: { now?: string } = {}): ConnectionDetail => {
    const r = seeded("connections.detail", connectionId);
    return {
      connectionId,
      provider: "aws",
      label: "Kepler AWS",
      accountMasked: `•••• ${String(r.int(1000, 9999))}`,
      state: "needs_attention",
      detail: "Verification failed. Existing services are still running.",
      deployRole: "ZenithDeploy",
      grantedPermissions: ["ecs:*", "rds:*", "s3:*", "iam:PassRole"],
      checkedAt: minutesAgo(opts.now ?? EXAMPLE_NOW, 3),
    };
  }
);

const reconnect = writeStub<[connectionId: string]>({
  id: "connections.reconnect",
  kind: "write",
  summary:
    "Re-verify a connection's access ({ status, detail }): run connection.verify, and when the trust policy changed, hand over to the guided connection.rotate flow. Running services are never touched.",
  screens: ["46"],
  replaceWith: "connection.verify / connection.rotate (src/lib/actions/defs/connection-lifecycle.ts)",
  label: "Reconnecting from here isn't available yet — re-check access in connection settings",
});

export const connections = { health, detail, reconnect } as const;

"use client";
/**
 * Connections — every one lists the exact access it holds, and every control
 * that changes one is admin-gated before it is pressed.
 */
import { useState, type Ref } from "react";
import { classifyAccountReadFailure } from "@/lib/view/account-read-failure";
import type { WorkspaceCloudInventory } from "@/lib/view/cloud-account-inventory";
import { WorkspaceAccountRecovery } from "./workspace-account-recovery";
import { Plug, Plus } from "lucide-react";
import type { Role } from "@/lib/actions/core";
import type { CloudConnection } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/ui/status-dot";
import { TimeAgo } from "@/components/ui/time-ago";
import { ActionConfirm, useRunAction } from "@/components/screens/shared";
import { useGate } from "./access";
import { WorkspaceCloudOverview } from "./workspace-cloud-overview";
import { CONN_DOT, unusableReason, type ProviderInfo } from "./shared";

type Pending =
  | { kind: "create"; provider: ProviderInfo; input: { provider: string; label?: string; region?: string } }
  | { kind: "zenith" }
  | { kind: "disconnect"; connection: CloudConnection };

export function ConnectionsSection({
  awsOnly = false,
  workspaceId, accountsHref = "/workspace/cloud-accounts",
  connections,
  providers,
  providerById,
  loaded,
  error, reloadAccounts, observedInventory, headingRef, readOnlyDetails = false,
  role,
  projectId,
  refresh,
}: {
  awsOnly?: boolean;
  workspaceId?: string;
  accountsHref?: string;
  connections: CloudConnection[];
  providers: ProviderInfo[];
  providerById: Map<string, ProviderInfo>;
  loaded: boolean;
  error: unknown;
  /** A read-only retry. Never substitute the general post-mutation refresh. */
  reloadAccounts?: () => void;
  readOnlyDetails?: boolean;
  observedInventory?: WorkspaceCloudInventory;
  headingRef?: Ref<HTMLHeadingElement>;
  role: Role | null | undefined;
  projectId: string;
  refresh: () => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const gate = useGate();
  const managedGate = gate(role, "connection.createZenith");
  const offerManaged =
    !awsOnly && providerById.has("zenith") && !connections.some((c) => c.provider === "zenith" && !c.revokedAt);
  const done = () => {
    setPending(null);
    refresh();
  };

  // A failed read is not an empty workspace. Do not render opaque server
  // diagnostics, which may contain credential, account, or provider details.
  if (error) return <WorkspaceAccountRecovery kind={classifyAccountReadFailure(error)} pending={false} failedAgain={false}
    onReload={reloadAccounts} loginHref="/login"/>;
  if (!loaded) return <section aria-label="Workspace cloud accounts" className="rounded-panel border border-line bg-bg2 px-5 py-4">
    <h2 className="text-[17px] font-semibold">Workspace cloud accounts</h2>
    <span role="status" className="sr-only">Loading workspace cloud accounts…</span>
    <div aria-hidden="true" className="mt-3"><Skeleton height={14} width="45%" /></div>
  </section>;

  const visible = awsOnly ? connections.filter(c => !!workspaceId && c.workspaceId === workspaceId) : connections;
  const list = visible.length > 0 && (readOnlyDetails ? <div className="space-y-2 text-xs text-ink-mute">
    <p>From your last workspace read. Open workspace accounts for current details or changes.</p>
    <ul className="grid gap-2">{visible.map(c=><li key={c.id} className="flex flex-wrap items-baseline gap-2">
      <span className="font-medium text-ink">{c.label}</span><span>{c.provider} · {c.revokedAt ? "revoked" : c.status}</span>
    </li>)}</ul>
  </div> : <div className="grid gap-3">
    {visible.map((c) => <ConnectionCard key={c.id} connection={c} activationBlocked={awsOnly && (c.provider !== "aws" || providerById.get("aws")?.availability !== "available")}
      unusable={unusableReason(c, providerById)} role={role} onChecked={refresh}
      onDisconnect={() => setPending({ kind: "disconnect", connection: c })} />)}
  </div>);
  return (
    <div className="space-y-3">
      {awsOnly && <WorkspaceCloudOverview inventory={observedInventory} headingRef={headingRef} connections={connections} providerById={providerById} workspaceId={workspaceId} href={accountsHref} role={role}/>}
      {awsOnly && list ? <details className="rounded-ctl text-[13px]">
        <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium text-ink-mute focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Saved connection details</summary>
        <div className="mt-2">{list}</div>
      </details> : list || (!awsOnly && <Card><p className="text-[13px] text-ink-mute">No connection records in this workspace.</p></Card>)}

      {!awsOnly && <NewConnectionForm
        providers={providers.filter((p) => p.id !== "zenith")}
        role={role}
        onSubmit={(provider, input) => setPending({ kind: "create", provider, input })}
      />}

      {offerManaged && (
        <Card
          title="Zenith managed platform"
          subtitle="Run on infrastructure Zenith operates. No cloud account, role or key to set up."
        >
          <Button
            variant="quiet"
            icon={<Plus className="h-3.5 w-3.5" />}
            disabled={!!managedGate}
            disabledReason={managedGate}
            onClick={() => setPending({ kind: "zenith" })}
          >
            Use the managed platform
          </Button>
        </Card>
      )}

      {!awsOnly && pending?.kind === "zenith" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="connection.createZenith"
          input={{}}
          scope={{ projectId }}
          title="Use the Zenith-managed platform"
          description="This records a connection that holds nothing of yours. Run Check afterwards, then pick it when you create an environment."
          confirmLabel="Connect"
          onDone={done}
        />
      )}

      {!awsOnly && pending?.kind === "create" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="connection.create"
          input={pending.input}
          scope={{ projectId }}
          title={`Connect ${pending.provider.displayName}`}
          description="The plan below lists the exact access this connection will hold — the same list the connection shows afterwards under Exact permissions."
          confirmLabel="Connect"
          onDone={done}
        />
      )}

      {pending?.kind === "disconnect" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="connection.disconnect"
          input={{ connectionId: pending.connection.id }}
          scope={{ projectId }}
          title={`Disconnect ${pending.connection.label}`}
          // The plan says whether this can happen at all and what it costs;
          // this line only states the part that is true either way.
          description="Zenith forgets how to reach this cloud. Nothing inside it is created, changed or deleted."
          confirmLabel="Disconnect"
          danger
          onDone={done}
        />
      )}
    </div>
  );
}

function ConnectionCard({
  activationBlocked,
  connection,
  unusable,
  role,
  onChecked,
  onDisconnect,
}: {
  activationBlocked: boolean;
  connection: CloudConnection;
  /** why environments cannot deploy through it, when that is the case */
  unusable: string | undefined;
  role: Role | null | undefined;
  onChecked: () => void;
  onDisconnect: () => void;
}) {
  const gate = useGate();
  const { run, busy } = useRunAction(onChecked);
  const inactive = connection.revokedAt ? "This connection was revoked. Use a new connection instead." : undefined;
  const checkGate = gate(role, "connection.check") ?? inactive ??
    (activationBlocked ? "Existing account shown for reference. This provider cannot be activated in the AWS beta." : undefined);
  const disconnectGate = gate(role, "connection.disconnect") ?? inactive;
  const recordedStatus = connection.revokedAt ? "revoked" : connection.status;

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          <StatusDot status={connection.revokedAt ? "idle" : CONN_DOT[connection.status]} label={recordedStatus} />
          <span className="break-words">{connection.label}</span>
          <span className="text-[12px] font-normal text-ink-mute">{recordedStatus}</span>
        </span>
      }
      subtitle={
        <>
          {connection.provider} · {connection.region} ·{" "}
          {connection.lastCheckedAt ? (
            <TimeAgo iso={connection.lastCheckedAt} prefix="checked" />
          ) : (
            "never checked"
          )}
        </>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="quiet"
            busy={busy}
            icon={<Plug className="h-3.5 w-3.5" />}
            disabled={!!checkGate}
            disabledReason={checkGate}
            onClick={() => run("connection.check", { input: { connectionId: connection.id } })}
          >
            Check
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!!disconnectGate}
            disabledReason={disconnectGate}
            onClick={onDisconnect}
          >
            Disconnect
          </Button>
        </>
      }
    >
      {unusable && (
        <p className="mb-3 text-[12.5px] text-ink-mute">
          Environments cannot deploy through this connection — {unusable}.
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-[12.5px] text-ink-mute select-none hover:text-ink">
          Declared access ({(connection.declaredPermissions ?? connection.grantedPermissions).length})
        </summary>
        <ul className="mt-2.5 space-y-1.5 border-l border-line pl-4 text-[12.5px] text-ink-mute">
          {(connection.declaredPermissions ?? connection.grantedPermissions).map((p) => (
            <li key={p} className="break-all font-mono">{p}</li>
          ))}
        </ul>
      </details>
    </Card>
  );
}

function NewConnectionForm({
  providers,
  role,
  onSubmit,
}: {
  providers: ProviderInfo[];
  role: Role | null | undefined;
  onSubmit: (
    provider: ProviderInfo,
    input: { provider: string; label?: string; region?: string }
  ) => void;
}) {
  const gate = useGate();
  const [open, setOpen] = useState(false);
  const first = providers.find((p) => p.availability === "available") ?? providers[0];
  const [providerId, setProviderId] = useState(first?.id ?? "");
  const [label, setLabel] = useState("");
  const [region, setRegion] = useState(first?.regions[0]?.id ?? "");
  const createGate = gate(role, "connection.create");

  const provider = providers.find((p) => p.id === providerId);

  // No adapters registered means nothing to connect — don't offer the button.
  if (providers.length === 0) return null;

  if (!open)
    return (
      <Button
        variant="quiet"
        icon={<Plus className="h-3.5 w-3.5" />}
        disabled={!!createGate}
        disabledReason={createGate}
        onClick={() => setOpen(true)}
      >
        Connect a cloud
      </Button>
    );

  return (
    <Card
      title="Connect a cloud"
      subtitle="The preview lists the exact access the connection will hold before anything is saved."
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Provider"
          help={provider ? provider.tagline : "No provider adapters are registered in this build."}
        >
          <Select
            value={providerId}
            onChange={(e) => {
              const next = providers.find((p) => p.id === e.target.value);
              setProviderId(e.target.value as ProviderInfo["id"]);
              setRegion(next?.regions[0]?.id ?? "");
            }}
            options={providers.map((p) => ({
              value: p.id,
              label:
                p.availability === "available"
                  ? `${p.displayName} · available`
                  : `${p.displayName} · ${p.availability}${p.availability === "planned" ? " — cannot be connected yet" : " — plans and exports only"}`,
              disabled: p.availability === "planned",
            }))}
          />
        </Field>
        <Field
          label="Region"
          help={provider?.regions.length ? "Where this connection operates." : "This provider exposes no regions."}
        >
          <Select
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            disabled={!provider?.regions.length}
            placeholder="default"
            options={(provider?.regions ?? []).map((r) => ({
              value: r.id,
              label: `${r.id} · ${r.label}`,
            }))}
          />
        </Field>
        <Field label="Label" help="Optional. Defaults to the provider and region.">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={provider ? `${provider.displayName} ${region || "default"}` : ""}
          />
        </Field>
      </div>
      <div className="mt-4 flex gap-2">
        <Button
          disabled={!!createGate || !provider || provider.availability === "planned"}
          disabledReason={
            createGate ?? (!provider
              ? "Pick a provider."
              : `${provider.displayName} is planned, not implemented — connecting it would do nothing.`)
          }
          onClick={() =>
            provider &&
            onSubmit(provider, {
              provider: provider.id,
              label: label.trim() || undefined,
              region: region || undefined,
            })
          }
        >
          Preview and connect
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

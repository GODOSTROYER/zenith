"use client";
/**
 * Connections — every one lists the exact access it holds, and every control
 * that changes one is admin-gated before it is pressed.
 */
import { useState } from "react";
import Link from "next/link";
import { isAwsBetaTarget } from "@/lib/beta/profile";
import { ArrowUpRight, CircleAlert, Cloud, Plug, Plus } from "lucide-react";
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
import { ActionConfirm, ErrorNote, useRunAction } from "@/components/screens/shared";
import { useGate } from "./access";
import { CONN_DOT, unusableReason, type ProviderInfo } from "./shared";

type Pending =
  | { kind: "create"; provider: ProviderInfo; input: { provider: string; label?: string; region?: string } }
  | { kind: "zenith" }
  | { kind: "disconnect"; connection: CloudConnection };

export function ConnectionsSection({
  awsOnly = false,
  connections,
  providers,
  providerById,
  loaded,
  error,
  role,
  projectId,
  refresh,
}: {
  awsOnly?: boolean;
  connections: CloudConnection[];
  providers: ProviderInfo[];
  providerById: Map<string, ProviderInfo>;
  loaded: boolean;
  error: unknown;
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

  if (error) return <section role="alert" className="rounded-panel border border-line bg-bg2 px-5 py-4">
    <div className="flex items-center gap-3"><CircleAlert size={18} aria-hidden className="shrink-0 text-warn"/><strong className="flex-1 text-sm">Couldn’t load cloud accounts</strong><Button onClick={refresh} size="sm">Retry connections</Button></div>
    <details className="ml-8 mt-2 text-xs text-ink-mute"><summary className="cursor-pointer">Error details</summary><div className="mt-2"><ErrorNote error={error}/></div></details>
  </section>;
  if (!loaded) return <Skeleton height={120} />;

  return (
    <div className="space-y-4">
      {awsOnly && (
        <section aria-label="Cloud accounts" className="flex flex-wrap items-center gap-4 rounded-panel border border-line bg-bg2 px-6 py-5">
          <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-card border border-line bg-bg1"><Cloud size={21} strokeWidth={1.6}/></span>
          <div className="min-w-0 flex-1"><h3 className="text-[17px] font-semibold tracking-tight">Cloud accounts</h3>
            <p className="mt-0.5 text-[13px] text-ink-mute">AWS private beta · {connections.length ? `${connections.length} saved connection${connections.length === 1 ? "" : "s"}` : "No saved connections"}</p></div>
          <Link href="/workspace/cloud-accounts" className="inline-flex min-h-10 items-center gap-2 rounded-ctl border border-control-line px-3.5 text-[13px] font-semibold hover:bg-inset focus-visible:outline-signal">
            Open cloud accounts <ArrowUpRight size={15} aria-hidden/>
          </Link>
        </section>
      )}
      {connections.length === 0 ? (
        !awsOnly && <Card><p className="text-[13px] text-ink-mute">No connection records in this workspace.</p></Card>
      ) : (
        <div className="grid gap-3">
          {connections.map((c) => (
            <ConnectionCard
              key={c.id}
              connection={c}
              activationBlocked={awsOnly && !isAwsBetaTarget(c.provider)}
              unusable={unusableReason(c, providerById)}
              role={role}
              onChecked={refresh}
              onDisconnect={() => setPending({ kind: "disconnect", connection: c })}
            />
          ))}
        </div>
      )}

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
  const checkGate = gate(role, "connection.check") ??
    (activationBlocked ? "Existing account shown for reference. This provider cannot be activated in the AWS beta." : undefined);
  const disconnectGate = gate(role, "connection.disconnect");

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          <StatusDot status={CONN_DOT[connection.status]} label={connection.status} />
          <span className="break-words">{connection.label}</span>
          <span className="text-[12px] font-normal text-ink-mute">{connection.status}</span>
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

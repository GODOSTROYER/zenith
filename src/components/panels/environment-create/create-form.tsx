"use client";
/**
 * Create environment (25). Name, a starting point, and where it runs; then
 * plan → apply through the real `env.create` (PLAN D9).
 *
 * Real: name, Copy/Blank (both `env.create`, class always staging — a copy
 * carries the source's hosting, region, budget and approval policy), Hosting,
 * Region, Secrets (per environment by construction), Database (each
 * environment provisions its own, nothing copies data), the plan and apply.
 * Example data: per-node prices and the additional cost (`environments.estimate`).
 * Not available: a per-environment service subset, reduced capacity and expiry
 * (`environments.overlay`, `environments.lifetime`) — shown read-only and said so.
 */
import { useEffect, useMemo, useState } from "react";
import { GitBranch, Plus } from "lucide-react";
import type { CloudConnection } from "@/lib/domain/types";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { requiredRoleOf, useShellOptional, type ProviderInfo } from "@/components/shell/shell-context";
import { useStagedEdit, type StagedEditRunner } from "@/components/canvas/use-staged-edit";
import { useStubRead } from "@/components/screens/use-stub";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { ServiceMark } from "@/components/marks/service-mark";
import { PanelBody, PanelFooter, PanelHeader } from "@/components/ui/panel";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { environments as envStubs } from "@/lib/stubs/environments";
import type { NodeRef } from "@/lib/stubs/shared";
import { roleShortfall } from "@/lib/domain/roles";
import { serviceKind } from "@/lib/view/service-kind";
import { money } from "@/lib/view/cost";
import {
  buildCreateInput,
  checkEnvName,
  copyLabel,
  copySourceOf,
  initialPlacement,
  suggestEnvName,
  type CreateStart,
} from "@/lib/view/env-recovery-create";

const TITLE = "Create environment";
const SUBTITLE = "Production data and secrets stay separate.";

/** Why a connection cannot be deployed through — the settings form's rule (settings/shared.ts). */
function unusableReason(c: CloudConnection, providers: Map<string, ProviderInfo>): string | undefined {
  const p = providers.get(c.provider);
  if (!p) return `this build has no ${c.provider} adapter`;
  if (p.availability === "preview") return `${p.displayName} is preview`;
  if (p.availability === "planned") return `${p.displayName} is planned`;
  if (c.revokedAt) return "revoked";
  if (c.status === "connecting") return "first check not finished";
  if (c.status !== "healthy") return c.status;
  return undefined;
}

export interface CreateEnvironmentFormProps {
  close: () => void;
  /** injected in tests */
  runner?: StagedEditRunner;
}

export function CreateEnvironmentForm({ close, runner }: CreateEnvironmentFormProps) {
  const data = useProjectDataOptional();
  if (!data) return <LoadingPanel />;
  return <Loaded close={close} runner={runner} data={data} />;
}

function LoadingPanel() {
  return (
    <>
      <PanelHeader variant="task" title={TITLE} subtitle={SUBTITLE} />
      <PanelBody>
        <div className="space-y-4 pt-4" aria-busy="true" aria-label="Loading the project">
          <Skeleton height={44} />
          <Skeleton height={36} />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} height={20} width={`${70 - i * 6}%`} />
          ))}
        </div>
      </PanelBody>
    </>
  );
}

function Loaded({
  close,
  runner,
  data,
}: CreateEnvironmentFormProps & { data: NonNullable<ReturnType<typeof useProjectDataOptional>> }) {
  const shell = useShellOptional();
  const boot = shell?.boot;
  const { project, environments, selectedEnvId, setSelectedEnv } = data;

  const providers = useMemo(() => new Map((boot?.providers ?? []).map((p) => [p.id, p])), [boot]);
  const connections = useMemo(
    () => (boot?.connections ?? []).map((c) => ({ c, why: unusableReason(c, providers) })),
    [boot, providers]
  );
  const source = copySourceOf(environments, selectedEnvId);
  const taken = environments.map((e) => e.name);

  const [name, setName] = useState(() => suggestEnvName(taken));
  const [start, setStart] = useState<CreateStart>(source ? "copy" : "blank");
  const placementFor = (s: CreateStart) =>
    initialPlacement(s, source, connections.map(({ c, why }) => ({ id: c.id, region: c.region, usable: !why })));
  const [placement, setPlacement] = useState(() => placementFor(start));
  // Connections arrive with the bootstrap; adopt a default once they do.
  useEffect(() => {
    if (!placement.connectionId && connections.length) setPlacement(placementFor(start));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connections.length]);

  const choose = (s: CreateStart) => {
    setStart(s);
    setPlacement(placementFor(s));
  };

  const nameCheck = checkEnvName(name, taken);
  const input = buildCreateInput(start, { name, ...placement }, source);

  // Role (D5): the registry's answer for env.create, editor by default.
  const required = requiredRoleOf(shell?.catalog ?? [], "env.create", "editor");
  const roleBlock = roleShortfall(required, boot?.role, "Creating an environment");

  const [createdId, setCreatedId] = useState<string>();
  const edit = useStagedEdit("env.create", input as unknown as Record<string, unknown>, {
    runner,
    onApplied: (result) => {
      const id = (result.data as { environmentId?: string } | undefined)?.environmentId;
      if (id) setCreatedId(id);
      else close();
    },
  });

  // The new environment is selectable once the refreshed project lists it.
  useEffect(() => {
    if (!createdId || !environments.some((e) => e.id === createdId)) return;
    setSelectedEnv(createdId);
    close();
  }, [createdId, environments, setSelectedEnv, close]);

  // Nodes and their example prices.
  const manifest = project.workingManifest;
  const nodes: (NodeRef & { mark: ReturnType<typeof serviceKind>["mark"] })[] = useMemo(
    () => [
      ...manifest.services.map((s) => ({ id: s.id, name: s.name, kind: s.kind, mark: serviceKind(s, manifest).mark })),
      ...manifest.resources.map((r) => ({ id: r.id, name: r.name, kind: r.kind, mark: serviceKind(r, manifest).mark })),
    ],
    [manifest]
  );
  const estimate = useStubRead(
    envStubs.estimate,
    project.id,
    { sourceEnvironmentId: start === "copy" ? source?.id : undefined, ...placement },
    { nodes: nodes.map(({ id, name: n, kind }) => ({ id, name: n, kind })) }
  );

  const selected = connections.find(({ c }) => c.id === placement.connectionId);
  const regions = selected ? (providers.get(selected.c.provider)?.regions ?? []) : [];
  const regionOptions = regions.some((r) => r.id === placement.region) || !placement.region
    ? regions
    : [{ id: placement.region, label: placement.region }, ...regions];

  const readOnly = !!roleBlock;
  const bootLoading = !boot;
  const notReady = bootLoading
    ? "Still loading this workspace's connections."
    : !placement.connectionId
      ? "This workspace has no connection to host the environment. Add one under Settings → Connections."
      : selected?.why
        ? `Zenith can't deploy through ${selected.c.label}: ${selected.why}. Pick another hosting connection.`
        : undefined;
  const blockReason = roleBlock ?? nameCheck.error ?? notReady;
  const preview = edit.preview;
  const applied = !!createdId;

  return (
    <>
      <PanelHeader variant="task" title={TITLE} subtitle={SUBTITLE} />
      <PanelBody>
        <div className="space-y-5 pt-4">
          {roleBlock && (
            <Callout tone="info" compact title="View only">
              {roleBlock}
            </Callout>
          )}

          {/* name */}
          <div>
            <Input
              aria-label="Environment name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={readOnly}
              maxLength={40}
              prefix={<GitBranch aria-hidden="true" className="h-4 w-4" />}
              className="h-12 [&_input]:text-[15px] [&_input]:font-semibold"
              aria-invalid={!!nameCheck.error || undefined}
              aria-describedby="env-create-name-help"
            />
            <p
              id="env-create-name-help"
              className={nameCheck.error ? "mt-1.5 text-[13px] text-err" : "mt-1.5 text-[13px] text-ink-mute"}
            >
              {nameCheck.error ?? nameCheck.note ?? "Lowercase letters, digits and dashes."}
            </p>
          </div>

          {/* start with */}
          <div>
            <h3 className="mb-2 text-[15px] font-semibold text-ink">Start with</h3>
            <SegmentedControl<CreateStart>
              label="Start with"
              appearance="raised"
              block
              value={start}
              onChange={choose}
              options={[
                {
                  value: "copy",
                  label: <span className={start === "copy" ? "text-signal-text" : undefined}>{copyLabel(source)}</span>,
                  disabled: !source || readOnly,
                  disabledReason: !source ? "There is no environment to copy yet." : roleBlock,
                },
                { value: "blank", label: "Blank", disabled: readOnly, disabledReason: roleBlock },
              ]}
            />
            <p className="mt-2 text-[13px] leading-5 text-ink-mute">
              {start === "copy" && source
                ? `Copies ${source.class === "production" ? "Production" : source.name}'s hosting, region, budget and approval policy — never its data or secrets.`
                : "Starts on the hosting and region you pick, with no budget and no approval gate."}
            </p>
          </div>

          {/* services */}
          <section aria-labelledby="env-create-services">
            <div className="flex items-center justify-between gap-3">
              <h3 id="env-create-services" className="text-[15px] font-semibold text-ink">
                Services
              </h3>
              <div className="flex items-center gap-2 text-[13.5px] text-ink-mute">
                <ExampleDataChip stubId={envStubs.estimate.info.id} />
                <span>{nodes.length} selected</span>
              </div>
            </div>
            <p className="mt-1 text-[13px] leading-5 text-ink-mute">{envStubs.overlay.info.label}.</p>
            {nodes.length === 0 ? (
              <p className="mt-3 text-[13.5px] text-ink-mute">
                This project has no services yet. The environment starts empty and runs whatever you deploy to it.
              </p>
            ) : (
              <ul className="mt-2">
                {nodes.map((n) => {
                  const usd = estimate.data?.perNodeMonthlyUsd[n.id];
                  return (
                    <li key={n.id} className="flex min-h-10 items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2.5" title={envStubs.overlay.info.label}>
                        <input
                          type="checkbox"
                          checked
                          disabled
                          readOnly
                          aria-labelledby={`env-create-node-${n.id}`}
                          className="h-4 w-4 shrink-0 cursor-not-allowed rounded-[4px] accent-signal"
                        />
                        <ServiceMark kind={n.mark} size={18} />
                        <span id={`env-create-node-${n.id}`} className="truncate text-[14.5px] text-ink">
                          {n.name}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[13px] text-ink-mute">
                        {usd === undefined ? <Skeleton width={28} height={14} /> : `${money(usd)} est.`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* settings */}
          <KeyValueList divided aria-label="Environment settings" className="border-t border-line">
            <KeyValueRow
              label="Capacity"
              value={!source || source.class === "production" ? "Same as Production" : `Same as ${source.name}`}
            />
            <KeyValueRow
              label="Hosting"
              value={
                bootLoading ? (
                  <Skeleton width={140} height={32} />
                ) : (
                  <Select
                    aria-label="Hosting"
                    className="w-[200px] max-w-full"
                    value={placement.connectionId}
                    disabled={readOnly}
                    placeholder={connections.length ? undefined : "No connection"}
                    onChange={(e) => {
                      const c = connections.find((x) => x.c.id === e.target.value)?.c;
                      setPlacement({ connectionId: e.target.value, region: c?.region ?? "" });
                    }}
                    options={connections.map(({ c, why }) => ({
                      value: c.id,
                      label: why ? `${c.label} — ${why}` : c.label,
                      disabled: !!why,
                    }))}
                  />
                )
              }
            />
            <KeyValueRow
              label="Region"
              mono
              value={
                bootLoading ? (
                  <Skeleton width={110} height={32} />
                ) : regionOptions.length > 1 ? (
                  <Select
                    aria-label="Region"
                    className="w-[200px] max-w-full font-mono"
                    value={placement.region}
                    disabled={readOnly}
                    onChange={(e) => setPlacement((p) => ({ ...p, region: e.target.value }))}
                    options={regionOptions.map((r) => ({ value: r.id, label: r.id }))}
                  />
                ) : (
                  placement.region || "—"
                )
              }
            />
            <KeyValueRow label="Database" value="New empty database" />
            <KeyValueRow label="Variables" value="Same as the project" />
            <KeyValueRow label="Secrets" value="Set separately" />
            <KeyValueRow label="Lifetime" value="Persistent" />
          </KeyValueList>
          <p className="-mt-2 text-[12.5px] leading-5 text-ink-mute">
            Nothing copies data: each environment provisions its own databases. Variables come from the project&apos;s
            shared configuration; secrets are set per environment. {envStubs.lifetime.info.label}.
          </p>
        </div>
      </PanelBody>

      {(preview || edit.error) && !applied && (
        <div className="shrink-0 px-5 sm:px-7" aria-live="polite">
          <div className="space-y-2 border-t border-line pt-4">
            {preview && (
              <>
                <p className="text-[13.5px] font-medium text-ink">{preview.summary}</p>
                <p className="text-[13px] text-ink-mute">
                  est. {money(preview.costDeltaUsd, { perMonth: true })} to create — costs start when you deploy to it.
                </p>
                {preview.warnings.map((w) => (
                  <Callout key={w} tone="warn" compact>
                    {w}
                  </Callout>
                ))}
                {preview.blocked && (
                  <Callout tone="err" compact title="Can't create this environment">
                    {preview.blocked}
                  </Callout>
                )}
              </>
            )}
            {edit.error && (
              <Callout tone="err" compact title={edit.error.message}>
                {edit.error.fix}
              </Callout>
            )}
          </div>
        </div>
      )}

      <PanelFooter
        start={
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[13px] text-ink-mute">
              Additional cost <ExampleDataChip stubId={envStubs.estimate.info.id} />
            </p>
            <p className="font-mono text-[18px] font-semibold text-ink">
              {estimate.data ? money(estimate.data.totalMonthlyUsd, { perMonth: true }) : "—"}{" "}
              <span className="font-sans text-[12px] font-normal text-ink-mute">est.</span>
            </p>
          </div>
        }
        secondary={
          preview && !applied ? (
            <Button variant="ghost" onClick={edit.reset} disabled={edit.applying}>
              Edit
            </Button>
          ) : undefined
        }
        primary={
          preview && !applied ? (
            <Button
              variant="primary"
              busy={edit.applying}
              disabled={!!preview.blocked || !!blockReason}
              disabledReason={preview.blocked ?? blockReason}
              onClick={() => void edit.apply()}
            >
              Confirm and create
            </Button>
          ) : (
            <Button
              variant="primary"
              icon={<Plus aria-hidden="true" className="h-4 w-4" />}
              busy={edit.planning || applied}
              disabled={!!blockReason}
              disabledReason={blockReason}
              onClick={() => void edit.plan()}
            >
              Create environment
            </Button>
          )
        }
      />
    </>
  );
}

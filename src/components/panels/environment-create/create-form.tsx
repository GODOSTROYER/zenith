"use client";
/**
 * Create environment (25). Name, a starting point, and where it runs; then
 * plan → apply through the real `env.create` (PLAN D9).
 *
 * Real: name, Copy/Blank (both `env.create`, class always staging — a copy
 * carries the source's hosting, region, budget and approval policy), Hosting,
 * Region, Secrets (per environment by construction), Database (each
 * environment provisions its own, nothing copies data), the plan and apply.
 * Per-node prices use the same server-side pricing model as a deploy plan.
 * AWS environments in the private beta get an expiry, chosen here up to the
 * default; every other environment stays persistent. Service/capacity overlays
 * are unavailable.
 */
import { useEffect, useMemo, useState } from "react";
import { GitBranch, Plus } from "lucide-react";
import type { CloudConnection } from "@/lib/domain/types";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { requiredRoleOf, useShellOptional, type ProviderInfo } from "@/components/shell/shell-context";
import { useStagedEdit, type StagedEditRunner } from "@/components/canvas/use-staged-edit";
import { useEnvironmentEstimate } from "@/lib/client/planning-estimates";
import { ServiceMark } from "@/components/marks/service-mark";
import { PanelBody, PanelFooter, PanelHeader } from "@/components/ui/panel";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import type { NodeRef } from "@/lib/stubs/shared";
import { roleShortfall } from "@/lib/domain/roles";
import { serviceKind } from "@/lib/view/service-kind";
import { money } from "@/lib/view/cost";
import { isAwsBetaTarget } from "@/lib/beta/profile";
import { BETA_LIFETIME_HOURS, lifetimeApplies, lifetimeLength } from "@/lib/env-lifetime/lifetime";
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
const LIFETIME_CHOICES = [24, 72, BETA_LIFETIME_HOURS];
const EMPTY_PLACEMENT = { connectionId: "", region: "" };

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
  const awsOnly = boot?.awsPrivateBeta === true;
  const bootLoading = !boot;
  const { project, environments, selectedEnvId, setSelectedEnv } = data;

  const providers = useMemo(() => new Map((boot?.providers ?? []).map((p) => [p.id, p])), [boot]);
  const connections = useMemo(
    () => (boot?.connections ?? []).map((c) => {
      const outsideBeta = awsOnly && !isAwsBetaTarget(c.provider);
      return { c, outsideBeta, why: outsideBeta ? "not available in the AWS private beta" : unusableReason(c, providers) };
    }),
    [awsOnly, boot, providers]
  );
  const hasUpcoming = connections.some(({ outsideBeta }) => outsideBeta);
  const source = copySourceOf(environments, selectedEnvId);
  const sourceConnection = connections.find(({ c }) => c.id === source?.connectionId);
  const copyBlock = awsOnly && source && (!sourceConnection || sourceConnection.why)
    ? "The original hosting connection cannot be used for a new environment in this beta. Start blank and choose an available connection."
    : undefined;
  const taken = environments.map((e) => e.name);

  const [name, setName] = useState(() => suggestEnvName(taken));
  const [startChoice, setStart] = useState<CreateStart>();
  const [placementChoice, setPlacement] = useState<{ connectionId: string; region: string }>();
  const start = startChoice ?? (boot && source && !copyBlock ? "copy" : "blank");
  // In beta, a disabled copy must not silently switch to AWS or a rehearsal.
  // Leave blank starts empty and let the operator explicitly choose the target.
  const placement = placementChoice ?? (awsOnly && (start === "blank" || copyBlock)
    ? EMPTY_PLACEMENT
    : initialPlacement(start, source, connections.map(({ c, why }) => ({ id: c.id, region: c.region, usable: !why }))));

  const choose = (s: CreateStart) => {
    setStart(s);
    setPlacement(undefined);
  };
  const selectPlacement = (next: typeof placement) => {
    setStart(start);
    setPlacement(next);
  };

  const nameCheck = checkEnvName(name, taken);
  const [lifetimeHours, setLifetimeHours] = useState(BETA_LIFETIME_HOURS);
  const expires = lifetimeApplies({}, connections.find(({ c }) => c.id === placement.connectionId)?.c.provider, awsOnly);
  const input = { ...buildCreateInput(start, { name, ...placement }, source), ...(expires ? { lifetimeHours } : {}) };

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

  // Nodes and their estimate if this working draft is deployed in the selected region.
  const manifest = project.workingManifest;
  const nodes: (NodeRef & { mark: ReturnType<typeof serviceKind>["mark"] })[] = useMemo(
    () => [
      ...manifest.services.map((s) => ({ id: s.id, name: s.name, kind: s.kind, mark: serviceKind(s, manifest).mark })),
      ...manifest.resources.map((r) => ({ id: r.id, name: r.name, kind: r.kind, mark: serviceKind(r, manifest).mark })),
    ],
    [manifest]
  );
  const selected = connections.find(({ c }) => c.id === placement.connectionId);
  const targetBlocked = awsOnly && !!placement.connectionId && (!selected || !!selected.why);
  const visiblePlacement = targetBlocked ? EMPTY_PLACEMENT : placement;
  const estimateTarget = !bootLoading && !targetBlocked && !(start === "copy" && copyBlock)
    && placement.connectionId && placement.region ? placement : undefined;
  const estimate = useEnvironmentEstimate(project.id, data.manifestHash, estimateTarget?.connectionId, estimateTarget?.region);
  const estimateData = estimateTarget ? estimate.data : undefined;
  const regions = selected && !targetBlocked ? (providers.get(selected.c.provider)?.regions ?? []) : [];
  const regionOptions = regions.some((r) => r.id === visiblePlacement.region) || !visiblePlacement.region
    ? regions
    : [{ id: visiblePlacement.region, label: visiblePlacement.region }, ...regions];

  const readOnly = !!roleBlock;
  const notReady = bootLoading
    ? "Still loading this workspace's connections."
    : (start === "copy" ? copyBlock : undefined) ??
      (!placement.connectionId || (awsOnly && !selected)
        ? connections.some(({ why }) => !why)
          ? "Choose an available hosting connection."
          : "No eligible hosting connection. Add one under Settings → Connections."
        : selected?.why
          ? `Zenith can't use ${selected.c.label}: ${selected.why}. Pick another hosting connection.`
          : undefined);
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
                  disabled: !source || !!copyBlock || readOnly || bootLoading,
                  disabledReason: !source ? "There is no environment to copy yet." : copyBlock ?? roleBlock ?? (bootLoading ? notReady : undefined),
                },
                { value: "blank", label: "Blank", disabled: readOnly, disabledReason: roleBlock },
              ]}
            />
            <p className="mt-2 text-[13px] leading-5 text-ink-mute">
              {start === "copy" && source && !copyBlock
                ? `Starts with ${source.class === "production" ? "Production" : source.name}'s hosting and region. Copies its budget and approval settings, not its data or secrets.`
                : awsOnly
                  ? "Starts on the hosting and region you choose. No budget or approval settings are copied."
                  : "Starts on the hosting and region you pick, with no budget and no approval gate."}
            </p>
            {copyBlock && <p className="mt-1 text-[12.5px] leading-5 text-ink-mute">{copyBlock}</p>}
          </div>

          {/* services */}
          <section aria-labelledby="env-create-services">
            <div className="flex items-center justify-between gap-3">
              <h3 id="env-create-services" className="text-[15px] font-semibold text-ink">
                Services
              </h3>
              <div className="flex items-center gap-2 text-[13.5px] text-ink-mute">
                <span>{nodes.length} selected</span>
              </div>
            </div>
            <p className="mt-1 text-[13px] leading-5 text-ink-mute">The estimate covers this project’s shared draft. Per-environment subsets are not available.</p>
            {nodes.length === 0 ? (
              <p className="mt-3 text-[13.5px] text-ink-mute">
                This project has no services yet. The environment starts empty and runs whatever you deploy to it.
              </p>
            ) : (
              <ul className="mt-2">
                {nodes.map((n) => {
                  const usd = estimateData?.perNodeMonthlyUsd[n.id];
                  return (
                    <li key={n.id} className="flex min-h-10 items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2.5" title="Service selection is shared across this project">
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
              value="Shared project settings"
            />
            <KeyValueRow
              label="Hosting"
              value={
                bootLoading ? (
                  <Skeleton width={140} height={32} />
                ) : (
                  <Select
                    aria-label="Hosting"
                    aria-describedby={awsOnly ? "env-create-beta-hosting" : undefined}
                    className="w-[200px] max-w-full"
                    value={visiblePlacement.connectionId}
                    disabled={readOnly}
                    placeholder={awsOnly ? "Choose a connection" : (connections.length ? undefined : "No connection")}
                    onChange={(e) => {
                      const next = connections.find((x) => x.c.id === e.target.value);
                      if (!next || next.why) return;
                      selectPlacement({ connectionId: next.c.id, region: next.c.region });
                    }}
                    options={connections.map(({ c, why, outsideBeta }) => {
                      const label = awsOnly && c.provider === "sandbox" ? `${c.label} (simulation)`
                        : awsOnly && c.provider === "localstack" ? `${c.label} (local emulator)` : c.label;
                      return { value: c.id, label: why && !outsideBeta ? `${label} — ${why}` : label, disabled: !!why };
                    })}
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
                    value={visiblePlacement.region}
                    disabled={readOnly}
                    onChange={(e) => selectPlacement({ ...visiblePlacement, region: e.target.value })}
                    options={regionOptions.map((r) => ({ value: r.id, label: r.id }))}
                  />
                ) : (
                  visiblePlacement.region || "—"
                )
              }
            />
            <KeyValueRow label="Database" value={awsOnly ? "Not provisioned on create" : "New empty database"} />
            <KeyValueRow label="Variables" value="Same as the project" />
            <KeyValueRow label="Secrets" value="Set separately" />
            <KeyValueRow
              label="Lifetime"
              value={expires ? (
                <Select
                  aria-label="Lifetime"
                  aria-describedby="env-create-lifetime-help"
                  className="w-[200px] max-w-full"
                  value={String(lifetimeHours)}
                  disabled={readOnly}
                  onChange={(e) => setLifetimeHours(Number(e.target.value))}
                  options={LIFETIME_CHOICES.map((hours) => ({ value: String(hours), label: `Expires in ${lifetimeLength(hours)}` }))}
                />
              ) : "Persistent"}
            />
          </KeyValueList>
          {awsOnly && (
            <p id="env-create-beta-hosting" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] leading-5 text-ink-mute">
              {hasUpcoming && <Chip>Coming soon</Chip>}
              <span>
                {hasUpcoming && "Other cloud connections are shown but disabled. "}
                AWS is the only cloud target. Live AWS deployment is paused. Sandbox and LocalStack are local rehearsals.
              </span>
            </p>
          )}
          <p className="-mt-2 text-[12.5px] leading-5 text-ink-mute">
            {awsOnly ? "Creating an environment does not deploy or copy data." : "Nothing copies data: each environment provisions its own databases."}{" "}
            Variables come from the project&apos;s shared configuration; secrets are set per environment.
          </p>
          {expires && (
            <p id="env-create-lifetime-help" className="-mt-2 text-[12.5px] leading-5 text-ink-mute">
              When it expires, new deploys stop and an admin is asked to review teardown. Nothing is deleted automatically, so AWS keeps charging until someone tears it down. An admin can extend it.
            </p>
          )}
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
              Estimated if deployed
            </p>
            <p className="font-mono text-[18px] font-semibold text-ink" title={estimateData?.label}>
              {estimateData ? money(estimateData.totalMonthlyUsd, { perMonth: true }) : "—"}{" "}
              <span className="font-sans text-[12px] font-normal text-ink-mute">{estimateData?.simulated ? "simulated · not billed" : "est."}</span>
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
              onClick={() => { selectPlacement(placement); void edit.plan(); }}
            >
              Create environment
            </Button>
          )
        }
      />
    </>
  );
}

"use client";
/**
 * What static analysis found in one inspected commit: the app picker for multi-app repositories,
 * services, datastores, environment variable NAMES (never values), build and migration commands,
 * risks, and the proposed manifest. Read-only: applying the plan lives in `apply-plan.tsx`.
 */
import { useState, type ReactNode } from "react";
import type { SourcePlan } from "@/lib/analysis/summary";
import type { DetectedApp } from "@/lib/analysis/apps";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { CodeBlock } from "@/components/ui/code-block";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";
import { appRootLabel, confidenceLabel, datastoreLabel, resourceKindLabel, serviceKindLabel, strategyLabel, toolLabel } from "@/components/sources/analysis-labels";

export interface InspectionView {
  owner: string;
  repo: string;
  commitSha: string;
  monorepo: boolean;
  truncated?: boolean;
  unknowns: string[];
  plan?: SourcePlan;
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return <section className="space-y-2 border-t border-line pt-4">
    <h3 className="text-[13px] font-medium text-ink">{title}{count !== undefined && <span className="ml-1.5 font-normal text-ink-mute">({count})</span>}</h3>
    {children}
  </section>;
}

const None = ({ children }: { children: ReactNode }) => <p className="text-[13px] text-ink-mute">{children}</p>;

/** Placeholder while an inspection is running. */
export function InspectionSkeleton() {
  return <div className="space-y-4" aria-busy="true" aria-label="Inspecting the repository">
    <Skeleton width="45%" />
    {[0, 1, 2].map((i) => <div key={i} className="space-y-2 border-t border-line pt-4"><Skeleton width="30%" /><Skeleton width="85%" /><Skeleton width="70%" /></div>)}
  </div>;
}

function AppPicker({ apps, selected, busy, onPick }: { apps: DetectedApp[]; selected?: string; busy: boolean; onPick: (root: string) => void }) {
  return <ul className="divide-y divide-line rounded-card border border-line">
    {apps.map((app) => {
      const active = selected === app.root;
      return <li key={app.root || "."} className={cx("flex flex-wrap items-center justify-between gap-3 px-3 py-2.5", active && "bg-bg1")}>
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-[13px] font-medium text-ink">{app.name}</p>
          <p className="truncate text-[12px] text-ink-mute">
            {appRootLabel(app.root)}{app.framework ? ` · ${app.framework}` : ""}{app.strategy ? ` · ${strategyLabel(app.strategy)}` : ""}
            {` · ${app.serviceCount} service${app.serviceCount === 1 ? "" : "s"}`}{app.datastores.length ? ` · ${app.datastores.map(datastoreLabel).join(", ")}` : ""}
          </p>
        </div>
        {active ? <Chip tone="info">Selected</Chip>
          : <Button size="sm" onClick={() => onPick(app.root)} disabled={busy} disabledReason="An inspection is already running.">Plan this app</Button>}
      </li>;
    })}
  </ul>;
}

function EnvList({ vars }: { vars: SourcePlan["envVars"] }) {
  const [all, setAll] = useState(false);
  const LIMIT = 16;
  const shown = all ? vars : vars.slice(0, LIMIT);
  const secrets = vars.filter((v) => v.classification === "secret").length;
  return <div className="space-y-2">
    <p className="text-[12px] text-ink-mute">{secrets} secret, {vars.length - secrets} config. Values are never read or shown; set secrets after applying.</p>
    <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
      {shown.map((v) => <li key={v.name} className="flex min-w-0 items-center gap-2 text-[13px]">
        <code className="truncate">{v.name}</code>
        <Chip tone={v.classification === "secret" ? "warn" : "neutral"}>{v.classification === "secret" ? "Secret" : "Config"}</Chip>
      </li>)}
    </ul>
    {vars.length > LIMIT && <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${vars.length}`}</Button>}
  </div>;
}

function Facts({ items }: { items: [string, ReactNode | undefined][] }) {
  const shown = items.filter(([, v]) => v !== undefined && v !== "");
  return <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[13px]">
    {shown.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-mute">{k}</dt><dd className="min-w-0 break-words text-ink">{v}</dd></div>)}
  </dl>;
}

export function InspectionResult({ result, busy, onPickApp }: { result: InspectionView; busy: boolean; onPickApp: (root: string) => void }) {
  const plan = result.plan;
  const scope = plan?.root !== undefined ? ` · ${appRootLabel(plan.root)}` : "";
  return <div className="space-y-4 text-[13px]">
    <p className="text-ink">
      <span className="font-medium">{result.owner}/{result.repo}</span> at commit <code>{result.commitSha.slice(0, 12)}</code>{scope}
      {result.truncated ? <span className="text-ink-mute"> · large repository, analysis is partial</span> : null}
    </p>

    {!plan && <Callout tone="warn" title="No deploy plan in this response">The server returned build roots only. Reload the page and inspect again.</Callout>}

    {plan && plan.multiApp && <Section title="Apps in this repository" count={plan.apps.length}>
      {plan.needsAppChoice && <p className="text-ink-mute">These apps are independent of each other. Pick the one to deploy and Zenith plans only that app.</p>}
      <AppPicker apps={plan.apps} selected={plan.root} busy={busy} onPick={onPickApp} />
    </Section>}

    {plan && !plan.needsAppChoice && <>
      {plan.services.length === 0 && plan.builds.length === 0 && <Callout tone="warn" title="No deployable app detected">
        No start command, framework or Dockerfile was found{plan.root ? ` under ${appRootLabel(plan.root)}` : ""}. Add a Dockerfile, or inspect the subdirectory that holds the app.
      </Callout>}

      <Section title="Services" count={plan.services.length}>
        {plan.services.length === 0 ? <None>No services detected.</None> : <ul className="divide-y divide-line">
          {plan.services.map((s) => <li key={`${s.root}:${s.name}`} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center gap-2"><strong className="text-ink">{s.name}</strong><Chip>{serviceKindLabel(s.kind)}</Chip>{s.confidence !== "high" && <Chip tone="warn">{confidenceLabel(s.confidence)}</Chip>}</div>
            <Facts items={[
              ["Directory", appRootLabel(s.root)],
              ["Port", s.port !== undefined ? String(s.port) : s.kind === "web" ? "Not detected" : undefined],
              ["Health check", s.healthPath ? <code>{s.healthPath}</code> : s.kind === "web" ? "Not detected" : undefined],
              ["Start command", s.startCommand ? <code>{s.startCommand}</code> : undefined],
              ["Image", s.image ? <code>{s.image}</code> : undefined],
            ]} />
          </li>)}
        </ul>}
      </Section>

      <Section title="Datastores" count={plan.datastores.length}>
        {plan.datastores.length === 0 ? <None>No databases, caches, queues or storage detected.</None> : <ul className="flex flex-wrap gap-2">
          {plan.datastores.map((d, i) => <li key={`${d.kind}:${d.root}:${i}`}>
            <Chip tone={d.supportedInV1 ? "neutral" : "warn"} title={d.supportedInV1 ? undefined : "Zenith cannot create this yet. Keep it external and set its connection details as a secret."}>
              {datastoreLabel(d.kind)}{d.engine ? ` (${d.engine})` : ""}{d.root ? ` · ${appRootLabel(d.root)}` : ""}{d.supportedInV1 ? "" : " · keep external"}
            </Chip>
          </li>)}
        </ul>}
      </Section>

      <Section title="Environment variables" count={plan.envVars.length}>
        {plan.envVars.length === 0 ? <None>No environment variables detected.</None> : <EnvList vars={plan.envVars} />}
      </Section>

      <Section title="Build" count={plan.builds.length}>
        {plan.builds.length === 0 ? <None>No build setup detected. Add a Dockerfile to build this app.</None> : <ul className="divide-y divide-line">
          {plan.builds.map((b) => <li key={b.root || "."} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center gap-2"><strong className="text-ink">{appRootLabel(b.root)}</strong><Chip tone={b.needsDockerfile ? "warn" : "neutral"}>{strategyLabel(b.strategy)}</Chip></div>
            <Facts items={[
              ["Dockerfile", b.dockerfile ? <code>{b.dockerfile}</code> : undefined],
              ["Install", b.installCommand ? <code>{b.installCommand}</code> : undefined],
              ["Build", b.buildCommand ? <code>{b.buildCommand}</code> : undefined],
              ["Output", b.outputDir ? <code>{b.outputDir}</code> : undefined],
            ]} />
            {b.needsDockerfile && <p className="text-[12px] text-ink-mute">Needs a Dockerfile before Zenith can build it in isolation.</p>}
          </li>)}
        </ul>}
      </Section>

      <Section title="Database migrations" count={plan.migrations.length}>
        {plan.migrations.length === 0 ? <None>No migration tool detected.</None> : <ul className="space-y-1">
          {plan.migrations.map((m, i) => <li key={`${m.root}:${m.tool}:${i}`}>{toolLabel(m.tool)}{m.root ? ` in ${appRootLabel(m.root)}` : ""}: <code>{m.command}</code></li>)}
        </ul>}
      </Section>
    </>}

    {(plan?.risks.length ?? 0) > 0 && <Callout tone="warn" title="Risks to review">
      <ul className="list-disc space-y-1 pl-4">{plan!.risks.map((r) => <li key={r}>{r}</li>)}</ul>
    </Callout>}
    {(() => {
      const unknowns = [...new Set([...(plan?.unknowns ?? []), ...result.unknowns])];
      return unknowns.length > 0 && <Section title="Not determined" count={unknowns.length}>
        <ul className="list-disc space-y-1 pl-4 text-ink-mute">{unknowns.map((u) => <li key={u}>{u}</li>)}</ul>
      </Section>;
    })()}

    {plan?.proposal && <ProposalView proposal={plan.proposal} />}
  </div>;
}

function ProposalView({ proposal }: { proposal: NonNullable<SourcePlan["proposal"]> }) {
  const m = proposal.manifest;
  return <Section title="Proposed deploy plan">
    <div className="flex flex-wrap items-center gap-2">
      <Chip tone={proposal.confidence === "high" ? "ok" : "warn"}>{confidenceLabel(proposal.confidence)}</Chip>
      <span className="text-ink-mute">{m.services.length} service{m.services.length === 1 ? "" : "s"}, {m.resources.length} resource{m.resources.length === 1 ? "" : "s"}, {m.routes.length} route{m.routes.length === 1 ? "" : "s"}, sandbox sizes</span>
    </div>
    {m.services.length + m.resources.length > 0 && <ul className="space-y-1">
      {m.services.map((s) => <li key={s.id}><strong>{s.name}</strong> · {serviceKindLabel(s.kind)}{s.port ? ` on port ${s.port}` : ""}{s.healthPath ? `, health ${s.healthPath}` : ""}{s.env.length ? `, ${s.env.length} secret${s.env.length === 1 ? "" : "s"} to set` : ""}</li>)}
      {m.resources.map((r) => <li key={r.id}><strong>{r.name}</strong> · {resourceKindLabel(r.kind)}</li>)}
    </ul>}
    {proposal.unresolved.length > 0 && <div className="space-y-1">
      <p className="font-medium text-ink">Decisions left to you</p>
      <ul className="list-disc space-y-1 pl-4 text-ink-mute">{proposal.unresolved.map((u) => <li key={u}>{u}</li>)}</ul>
    </div>}
    <details className="rounded-card border border-line bg-bg1">
      <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium">Manifest JSON</summary>
      <div className="p-3 pt-0"><CodeBlock code={JSON.stringify(m, null, 2)} title="manifest.json" maxHeight={360} /></div>
    </details>
  </Section>;
}

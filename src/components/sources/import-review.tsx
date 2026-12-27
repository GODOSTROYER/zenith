"use client";
/**
 * What an import will build and what Zenith is unsure about, in the same words on the import and review screens.
 * Presentation only: every fact and question comes from `lib/view/setup-import-review`.
 */
import type { ReactNode } from "react";
import { Chip } from "@/components/ui/chip";
import { evidenceLabel, REVOKE_KEEPS, REVOKE_STOPS, type EvidenceRef, type ImportFindings, type ImportQuestion } from "@/lib/view/setup-import-review";
import { datastoreLabel } from "./analysis-labels";

const folderLabel = (dir: string) => dir || "Repository root";

/** `Seen in apps/web/server.js:12` */
export function Evidence({ items }: { items: readonly EvidenceRef[] }) {
  if (!items.length) return null;
  const shown = [...new Set(items.map(evidenceLabel))];
  return <span className="block text-[12px] leading-[17px] text-ink-mute [overflow-wrap:anywhere]">Seen in {shown.slice(0, 3).map((label, i) => <span key={label}>{i > 0 && ", "}<code>{label}</code></span>)}{shown.length > 3 && ` and ${shown.length - 3} more`}</span>;
}

/** How sure Zenith is of a value: read from the code, chosen by a person, or only assumed. */
export function BasisChip({ basis }: { basis: "detected" | "assumed" | "chosen" }) {
  return basis === "detected" ? <Chip tone="ok">From your code</Chip> : basis === "assumed" ? <Chip tone="warn">Assumed</Chip> : <Chip tone="neutral">Set by you</Chip>;
}

const Value = ({ children, basis }: { children: ReactNode; basis?: "detected" | "assumed" | "chosen" }) =>
  <span className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end sm:text-right"><span className="min-w-0 text-[14px] font-medium text-ink [overflow-wrap:anywhere]">{children}</span>{basis && <BasisChip basis={basis} />}</span>;

export interface SourceFacts { repository: string; commitSha?: string; ref: string; branch?: string; dockerfile?: string; contextDir: string; port?: number; healthPath?: string; findings?: ImportFindings }

/** Long paths wrap instead of being cut off: this is the exact source a person is about to approve. */
const Row = ({ label, value }: { label: string; value: ReactNode }) =>
  <div className="flex min-h-9 flex-col gap-0.5 py-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6"><dt className="shrink-0 text-[13px] text-ink-mute">{label}</dt><dd className="min-w-0">{value}</dd></div>;

/** The exact source a deployment builds. */
export function SourceFactsList({ facts }: { facts: SourceFacts }) {
  const { findings } = facts;
  const basis = (value: unknown, found: { value: unknown } | undefined, fallback: boolean) => !findings ? undefined : found && found.value === value ? "detected" as const : fallback ? "assumed" as const : "chosen" as const;
  return <dl aria-label="What will be built">
    <Row label="Repository" value={<Value>{facts.repository}</Value>} />
    <Row label="Commit" value={facts.commitSha
      ? <Value><code title={facts.commitSha}>{facts.commitSha.slice(0, 12)}</code>{facts.branch && <span className="font-normal text-ink-mute"> from {facts.branch}</span>}</Value>
      : <Value basis="assumed">Newest on {facts.ref}</Value>} />
    <Row label="Dockerfile" value={<Value>{facts.dockerfile ? <code>{facts.dockerfile}</code> : "Not set"}</Value>} />
    <Row label="Build folder" value={<Value basis={findings ? findings.context.basis === "copy_sources" ? "detected" : findings.context.basis === "chosen" ? "chosen" : "assumed" : undefined}>{facts.contextDir ? <code>{facts.contextDir}</code> : folderLabel("")}</Value>} />
    <Row label="Port" value={<Value basis={basis(facts.port, findings?.port, !findings?.port && facts.port === 3000)}>{facts.port ?? "Not set"}</Value>} />
    <Row label="Health check" value={<Value basis={facts.healthPath ? basis(facts.healthPath, findings?.healthPath, false) : findings ? "assumed" : undefined}>{facts.healthPath ? <code>{facts.healthPath}</code> : "Hosting provider's default"}</Value>} />
  </dl>;
}

/** Variables, data stores and risks the code shows. Names only: Zenith never reads a value. */
export function FindingsList({ findings, supplied, connected }: { findings: ImportFindings; supplied: ReadonlySet<string>; connected?: ReadonlySet<string> }) {
  const heading = "text-[13px] font-semibold text-ink";
  return <div className="space-y-4 text-[13px]">
    <section aria-label="Variables">
      <h4 className={heading}>Variables ({findings.envVars.length})</h4>
      {findings.envVars.length ? <ul className="mt-1 max-h-72 divide-y divide-line overflow-y-auto [scrollbar-width:thin]">{findings.envVars.map(v =>
        <li key={v.name} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2">
          <div className="min-w-0 flex-1"><code className="text-ink [overflow-wrap:anywhere]">{v.name}</code><Evidence items={v.evidence} /></div>
          <span className="flex shrink-0 gap-1.5">{v.classification === "secret" && <Chip tone="neutral">Secret</Chip>}{supplied.has(v.name) ? <Chip tone="ok">Has a value</Chip> : <Chip tone="warn">No value yet</Chip>}</span>
        </li>)}</ul>
        : <p className="mt-1 text-ink-mute">No variable names were found in the code. Check your app&apos;s own settings before deploying.</p>}
    </section>
    <section aria-label="Data stores">
      <h4 className={heading}>Data stores ({findings.datastores.length})</h4>
      {findings.datastores.length ? <ul className="mt-1 divide-y divide-line">{findings.datastores.map(d =>
        <li key={d.kind} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2">
          <div className="min-w-0 flex-1 text-ink">{datastoreLabel(d.kind)}<Evidence items={d.evidence} /></div>
          {connected?.has(d.kind) ? <Chip tone="ok">Connected</Chip> : <Chip tone="warn">{d.supported ? "Not in the draft" : "Bring your own"}</Chip>}
        </li>)}</ul>
        : <p className="mt-1 text-ink-mute">None found in the code.</p>}
    </section>
    {findings.risks.length > 0 && <section aria-label="Risks">
      <h4 className={heading}>Risks ({findings.risks.length})</h4>
      <ul className="mt-1 max-h-60 list-disc space-y-1 overflow-y-auto pl-5 text-ink [scrollbar-width:thin]">{findings.risks.map(r => <li key={r} className="[overflow-wrap:anywhere]">{r}</li>)}</ul>
    </section>}
  </div>;
}

/** Everything a person has to accept before this deploys. */
export function OpenQuestions({ questions }: { questions: readonly ImportQuestion[] }) {
  return <ul className="space-y-2.5 text-[13px] text-ink">{questions.map(q =>
    <li key={q.id} className="border-l-2 border-warn pl-3 [overflow-wrap:anywhere]">{q.text}<Evidence items={q.evidence} /></li>)}</ul>;
}

/** What stopping repository access does and does not do. */
export function RevokeEffects() {
  return <ul className="list-disc space-y-1 pl-5 text-[13px]">
    <li>{REVOKE_STOPS}</li><li>{REVOKE_KEEPS}</li><li>The GitHub App stays installed on GitHub until you remove it there.</li>
  </ul>;
}


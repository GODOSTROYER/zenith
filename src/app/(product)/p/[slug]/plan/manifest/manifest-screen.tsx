"use client";
/**
 * 35a Application manifest — the working manifest of one node, or the whole
 * manifest as generated YAML.
 *
 * Real: the working manifest (`project.workingManifest`), the environment and
 * its cloud connection (Hosting), and that environment's pending changeset
 * (Planned change). The YAML is a read-only rendering made in the browser
 * (`manifestToYaml`); the manifest is stored as JSON and edited on Source
 * (PLAN D12). The `zenith.yaml` file name is the `manifest.sourceFile` stub:
 * no such file exists in the repository, and the page says so.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Braces, Cloud, FileText, LayoutGrid, Minus, Pencil, Plus, ShieldCheck } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { ServiceMark } from "@/components/marks/service-mark";
import { SimulatedChip } from "@/components/screens/badges";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { PageHeader } from "@/components/screens/page-header";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useStubRead } from "@/components/screens/use-stub";
import { useShell } from "@/components/shell/shell-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Callout } from "@/components/ui/callout";
import { CodeBlock } from "@/components/ui/code-block";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile } from "@/components/ui/icon-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { cx } from "@/lib/format";
import { manifest as manifestStubs } from "@/lib/stubs/manifest";
import type { ManifestGraph } from "@/lib/view/manifest-shape";
import {
  describeNode,
  envDisplayName,
  hostingFacts,
  manifestNodes,
  manifestToYaml,
  parseManifestView,
  plannedChange,
  selectManifestNode,
  type ManifestRow,
  type ManifestView,
} from "@/lib/view/plan-release-manifest";

/** A link drawn as the kit's `quiet` button (the kit has no link-button yet — see the S4 progress file). */
const QUIET_LINK =
  "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-inset";

function Rows({ rows, label }: { rows: ManifestRow[]; label: string }) {
  if (rows.length === 0) return null;
  return (
    <KeyValueList aria-label={label} className="py-3">
      {rows.map((r) => (
        <KeyValueRow key={r.label} label={r.label} value={r.value} mono={r.mono} />
      ))}
    </KeyValueList>
  );
}

export function ManifestScreen() {
  const { data, env } = useSelectedEnv();
  const { boot } = useShell();
  const href = useProjectHref();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const working = data.project.workingManifest as unknown as ManifestGraph;
  const changeset = env ? data.changesets[env.id] : undefined;
  const view = parseManifestView(params.get("view"));
  const requested = params.get("node");
  const { nodeId, requestedMissing } = useMemo(
    () => selectManifestNode(working, changeset, requested),
    [working, changeset, requested]
  );
  const node = nodeId ? describeNode(working, nodeId) : null;
  const nodes = useMemo(() => manifestNodes(working), [working]);
  const change = nodeId ? plannedChange(changeset, working, nodeId) : null;
  const connection = boot?.connections.find((c) => c.id === env?.connectionId);
  const hosting = hostingFacts(env, connection, boot?.providers);
  const simulated = changeset?.cost?.simulated === true;
  const sourceFile = useStubRead(manifestStubs.sourceFile, data.project.id);
  const envName = env ? envDisplayName(env.name) : "";
  const canEdit = boot?.role !== "viewer";

  const setQuery = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) next.delete(k);
      else next.set(k, v);
    }
    if (env && !next.get("env")) next.set("env", env.id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const scopeAll = params.get("scope") !== "node";
  const yaml = useMemo(
    () => (view === "yaml" ? manifestToYaml(data.project.workingManifest, scopeAll || !nodeId ? {} : { nodeId }) : ""),
    [view, data.project.workingManifest, scopeAll, nodeId]
  );

  const ask = node
    ? `Explain the ${node.name} settings in the ${envName} manifest${change ? ` and the planned change (${change.opLabel.toLowerCase()})` : ""}.`
    : `Explain the ${envName} application manifest.`;
  const gimbalHref = href("", { panel: "gimbal", ask });

  const header = (
    <PageHeader
      back={{ href: href("plan"), label: "Back to plan" }}
      title="Application manifest"
      meta={[envName, change?.title ?? (node ? "No pending change" : undefined)]}
      actions={
        <Link href={gimbalHref} className={QUIET_LINK}>
          <GimbalMark size={20} />
          <span className="max-sm:hidden">Explain with Gimbal</span>
          <span className="sm:hidden">Gimbal</span>
        </Link>
      }
    />
  );

  if (nodes.length === 0)
    return (
      <PageLayout width="document">
        {header}
        <EmptyState
          icon={<Braces className="h-5 w-5" />}
          title="This manifest is empty"
          body="Add a service and it appears here, with its settings and the change planned for this environment."
          action={
            canEdit ? (
              <Link href={href("", { panel: "add-service" })} className={QUIET_LINK}>
                <Plus aria-hidden="true" className="h-4 w-4" /> Add a service
              </Link>
            ) : undefined
          }
          secondaryAction={
            <Link href={href("source")} className="text-[14px] font-semibold text-signal-text hover:underline">
              Open Source
            </Link>
          }
        />
      </PageLayout>
    );

  const toolbar = (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <SegmentedControl<ManifestView>
        label="Manifest view"
        appearance="tinted"
        className="max-sm:w-full"
        block={false}
        value={view}
        onChange={(v) => setQuery({ view: v === "yaml" ? "yaml" : undefined })}
        options={[
          { value: "visual", label: <span className="inline-flex items-center gap-2"><LayoutGrid aria-hidden="true" className="h-4 w-4" />Visual</span> },
          { value: "yaml", label: <span className="inline-flex items-center gap-2"><Braces aria-hidden="true" className="h-4 w-4" />Manifest (YAML)</span> },
        ]}
      />
      <div className="flex items-center gap-2 text-ink-mute max-sm:hidden">
        <FileText aria-hidden="true" className="h-4 w-4" />
        <span className="font-mono text-[13px]">{sourceFile.data?.path ?? "zenith.yaml"}</span>
        <ExampleDataChip stubId={manifestStubs.sourceFile.info.id} label={manifestStubs.sourceFile.info.label} />
      </div>
    </div>
  );

  const picker = (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <label htmlFor="manifest-node" className="text-[13px] text-ink-mute">
        Showing
      </label>
      <Select
        id="manifest-node"
        className="max-w-[320px]"
        value={nodeId ?? ""}
        onChange={(e) => setQuery({ node: e.target.value })}
        options={nodes.map((n) => ({ value: n.id, label: `${n.name} — ${n.kindLabel}` }))}
      />
    </div>
  );

  const missingNote = requestedMissing && node && (
    <Callout tone="warn" compact className="mb-4">
      This manifest has no node “{requested}”. Showing {node.name} instead.
    </Callout>
  );

  if (view === "yaml")
    return (
      <PageLayout width="document">
        {header}
        {toolbar}
        {missingNote}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-ink-mute">
            Generated view — not stored as a file in your repository. Edit the manifest in Source.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {node && (
              <SegmentedControl
                size="sm"
                label="YAML scope"
                value={scopeAll ? "all" : "node"}
                onChange={(v) => setQuery({ scope: v === "node" ? "node" : undefined })}
                options={[
                  { value: "all", label: "Whole manifest" },
                  { value: "node", label: `${node.name} only` },
                ]}
              />
            )}
            <Link href={href("source")} className={cx(QUIET_LINK, "h-8 px-2.5 text-[13px]")}>
              <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
              {canEdit ? "Edit in Source" : "Open Source"}
            </Link>
          </div>
        </div>
        <CodeBlock
          code={yaml}
          title={`${sourceFile.data?.path ?? "zenith.yaml"} · generated, read-only`}
          lineNumbers
          maxHeight={640}
        />
      </PageLayout>
    );

  const aside = (
    <>
      <DetailCard
        icon={<Cloud aria-hidden="true" className="h-[18px] w-[18px]" />}
        title="Hosting"
        divided={false}
        trailing={simulated ? <SimulatedChip title="Sandbox: nothing is provisioned or billed." /> : undefined}
      >
        {hosting && (
          <KeyValueList aria-label="Hosting">
            <KeyValueRow label="Provider" value={hosting.provider} />
            <KeyValueRow label="Region" value={hosting.region} mono />
            <KeyValueRow label="Account" value={hosting.account} />
          </KeyValueList>
        )}
        <div className="mt-3 border-t border-line pt-3">
          <KeyValueList aria-label="Planned change">
            <KeyValueRow
              label={<span className="font-semibold text-ink">Planned change</span>}
              value={
                <span className={cx("text-[14px] font-semibold", change ? (change.op === "delete" ? "text-err" : "text-signal-text") : "text-ink-mute")}>
                  {change?.opLabel ?? "None"}
                </span>
              }
            />
            {change ? (
              change.rows.map((r) => <KeyValueRow key={r.label} label={r.label} value={r.value} mono={r.mono} />)
            ) : (
              <p className="py-1.5 text-[13px] text-ink-mute">
                {envName} already runs this node as the manifest describes it.
              </p>
            )}
          </KeyValueList>
        </div>
      </DetailCard>
      <p className="mt-4 flex items-start gap-2.5 px-1 text-[13px] leading-5 text-ink-mute">
        <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <span>Only secret names appear in the manifest. Values stay in the secret store.</span>
      </p>
    </>
  );

  const main = node && (
    <section aria-labelledby="manifest-node-title">
      {picker}
      {missingNote}
      <div className="flex items-center gap-3 border-b border-line pb-4">
        <IconTile size={40}>
          <ServiceMark kind={node.mark} size={20} />
        </IconTile>
        <div className="min-w-0 flex-1">
          <h2 id="manifest-node-title" className="truncate text-[18px] font-semibold text-ink">
            {node.name}
          </h2>
          <p className="text-[13px] text-ink-mute">{node.kindLabel}</p>
        </div>
        <span className="max-w-[40%] truncate font-mono text-[13px] text-ink-mute" title="Node id">
          {node.id}
        </span>
      </div>
      <Rows rows={node.primary} label="Basics" />
      <div className="border-t border-line">
        <Rows rows={node.secondary} label="Runtime settings" />
      </div>
      {node.advanced.length > 0 && (
        <div className="border-t border-line">
          <button
            type="button"
            aria-expanded={advancedOpen}
            aria-controls="manifest-advanced"
            onClick={() => setAdvancedOpen((o) => !o)}
            className="flex min-h-12 w-full items-center justify-between rounded-ctl text-left text-[14px] font-semibold text-ink hover:text-signal-text"
          >
            Advanced settings
            {advancedOpen ? <Minus aria-hidden="true" className="h-4 w-4 text-ink-mute" /> : <Plus aria-hidden="true" className="h-4 w-4 text-ink-mute" />}
          </button>
          {advancedOpen && (
            <div id="manifest-advanced">
              <Rows rows={node.advanced} label="Advanced settings" />
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-[13px] text-ink-mute">
        {canEdit ? "To change these settings, " : "These settings are edited "}
        <Link href={href("", { panel: node.type === "route" ? undefined : "service", service: node.type === "route" ? undefined : node.id })} className="font-semibold text-signal-text hover:underline">
          {canEdit ? "open it on the canvas" : "on the canvas"}
        </Link>{" "}
        or in{" "}
        <Link href={href("source")} className="font-semibold text-signal-text hover:underline">
          Source
        </Link>
        .
      </p>
    </section>
  );

  return (
    <PageLayout width="document">
      {header}
      {toolbar}
      <TwoColumn main={main} aside={aside} asideWidth="md" asideLabel="Hosting and planned change" />
    </PageLayout>
  );
}

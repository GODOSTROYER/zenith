"use client";
/**
 * Manifest source — the system as code (the "Manifest" entry in the project
 * More menu, and the "Edit" target of the Application manifest screen).
 *
 * The manifest is the one model: what you read here is exactly what the map
 * draws and what a deploy snapshots. Save validates, previews the resulting
 * changes, and replaces the working copy through project.updateManifest —
 * the same audited action pipeline the visual editor uses.
 */
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs } from "@/components/ui/tabs";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useProjectHref } from "@/components/shell/use-project-href";
import { DeployedTab } from "./deployed-tab";
import { WorkingTab } from "./working-tab";

const ExportPanel = dynamic(() => import("@/components/screens/export-panel").then((m) => m.ExportPanel), {
  loading: () => <Skeleton height={120} />,
});

export default function SourcePage() {
  const { data, env, projectId, refresh } = useSelectedEnv();
  const href = useProjectHref();
  const [tab, setTab] = useState("working");
  const [dirty, setDirty] = useState(false);

  const working = data?.project.workingManifest;
  const workingJson = useMemo(
    () => (working ? JSON.stringify(working, null, 2) : ""),
    [working]
  );

  if (!data || !working)
    return (
      <div className="h-full overflow-y-auto">
        <PageLayout width="view">
          <div className="space-y-4" aria-busy="true" aria-label="Loading the manifest">
            <Skeleton height={36} width="12rem" />
            <Skeleton height={18} width="20rem" />
            <div className="pt-6">
              <Skeleton height={320} />
            </div>
          </div>
        </PageLayout>
      </div>
    );

  // The payload already carries revision metadata, so the tab can name the
  // live revision without a second request for a manifest nobody is reading.
  const deployedMeta = data.revisions.find((r) => r.id === env?.deployedRevisionId);
  const deployedLabel = deployedMeta
    ? `Deployed (r${deployedMeta.number})`
    : env?.deployedRevisionId
      ? "Deployed"
      : "Deployed (none)";

  const deployedNote = deployedMeta
    ? `r${deployedMeta.number} live in ${env?.name ?? "this environment"}`
    : env?.deployedRevisionId
      ? `Deployed in ${env.name}`
      : `${env?.name ?? "This environment"} not deployed yet`;

  return (
    <div className="h-full overflow-y-auto">
    <PageLayout width="view">
      <PageHeader
        back={{ href: href("plan/manifest"), label: "Application manifest" }}
        title="Manifest"
        status={
          <StatusBadge variant={dirty ? "pill" : "soft"} tone={dirty ? "warn" : "idle"}>
            {dirty ? "Unsaved changes" : "Working copy saved"}
          </StatusBadge>
        }
        meta={["zenith.manifest.json", deployedNote]}
      />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          {
            value: "working",
            label: "Working copy",
            badge: dirty ? <Chip tone="warn">Unsaved</Chip> : undefined,
          },
          { value: "deployed", label: deployedLabel },
          { value: "export", label: "Export" },
        ]}
      />

      <div className="mt-5">
        {/*
          The working copy stays mounted: switching tabs with unsaved text used
          to unmount the editor and throw the text away silently. Hidden, not
          discarded — the tab badge above says it is still there.
        */}
        <div hidden={tab !== "working"}>
          <WorkingTab
            active={tab === "working"}
            json={workingJson}
            manifest={working}
            manifestHash={data.manifestHash}
            projectId={projectId}
            onDirtyChange={setDirty}
            refresh={refresh}
          />
        </div>

        {tab === "deployed" && (
          <DeployedTab
            revisions={data.revisions}
            deployedRevisionId={env?.deployedRevisionId}
            envName={env?.name}
            working={working}
          />
        )}

        {tab === "export" && (
          <ExportPanel
            environmentId={env?.id}
            environmentName={env?.name}
            workingManifest={working}
          />
        )}
      </div>
    </PageLayout>
    </div>
  );
}

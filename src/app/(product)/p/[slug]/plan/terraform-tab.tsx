"use client";
/**
 * 35b Terraform tab. The real export (`GET /api/environments/:id/export`)
 * describes the deployed revision once there is one, else the working copy —
 * this says which. When the draft differs from what the export shows, or the
 * export fails, the `plan.terraformPreview` read stub fills in, labelled as
 * example data. Read-only.
 */
import { useEffect, useMemo, useState } from "react";
import { FileCode2 } from "lucide-react";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubRead } from "@/components/screens/use-stub";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { CodeBlock } from "@/components/ui/code-block";
import { Skeleton } from "@/components/ui/skeleton";
import { useEnvironmentExport, type PlanExportFile } from "@/lib/client/plan-release-plan";
import type { Environment } from "@/lib/domain/types";
import { cx } from "@/lib/format";
import { plan as planStubs } from "@/lib/stubs/plan";
import type { NodeRef } from "@/lib/stubs/shared";
import { terraformPlanView } from "@/lib/view/plan-release-plan";

export interface TerraformTabProps {
  env: Environment;
  pendingChanges: number;
  nodes: NodeRef[];
}

export function TerraformTab({ env, pendingChanges, nodes }: TerraformTabProps) {
  const exp = useEnvironmentExport(env.id, true);
  const view = terraformPlanView({
    envName: env.name,
    pendingChanges,
    source: exp.data?.source,
    failed: Boolean(exp.error),
  });
  const preview = useStubRead(planStubs.terraformPreview, env.id, { source: "working" as const, nodes });

  if (exp.loading && !exp.data && !exp.error)
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading Terraform files">
        <Skeleton height={18} width="60%" />
        <Skeleton height={280} />
      </div>
    );

  return (
    <div className="flex min-w-0 flex-col gap-8">
      {exp.error && (
        <Callout
          tone="err"
          title="The Terraform export failed"
          actions={
            <Button size="sm" onClick={exp.refresh}>
              Try again
            </Button>
          }
        >
          {exp.error.message}
          {exp.error.fix ? ` ${exp.error.fix}` : ""}
        </Callout>
      )}

      {view.showExport && exp.data && (
        <section aria-labelledby="tf-export-h" className="min-w-0">
          <h2 id="tf-export-h" className="text-[18px] font-semibold leading-6 text-ink sm:text-[20px]">
            {exp.data.source.kind === "revision" ? `Revision ${exp.data.source.number}` : "Your draft"}
          </h2>
          <p className="mt-1 text-[14px] leading-6 text-ink-mute">{view.exportNote}</p>
          <FileBrowser files={exp.data.files} className="mt-4" />
        </section>
      )}

      {view.showPreview && (
        <section aria-labelledby="tf-preview-h" className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="tf-preview-h" className="text-[18px] font-semibold leading-6 text-ink sm:text-[20px]">
              Your draft
            </h2>
            <ExampleDataChip stubId={planStubs.terraformPreview.info.id} label={planStubs.terraformPreview.info.label} />
          </div>
          <p className="mt-1 text-[14px] leading-6 text-ink-mute">{view.previewNote}</p>
          {preview.data ? (
            <FileBrowser files={preview.data.files} className="mt-4" />
          ) : (
            <Skeleton height={160} className="mt-4" />
          )}
        </section>
      )}
    </div>
  );
}

function FileBrowser({ files, className }: { files: PlanExportFile[]; className?: string }) {
  const paths = useMemo(() => files.map((f) => f.path), [files]);
  const [selected, setSelected] = useState(paths[0]);
  useEffect(() => {
    if (!selected || !paths.includes(selected)) setSelected(paths[0]);
  }, [paths, selected]);
  const file = files.find((f) => f.path === selected) ?? files[0];

  if (!files.length)
    return (
      <p className={cx("flex items-center gap-2 text-[14px] text-ink-mute", className)}>
        <FileCode2 aria-hidden="true" className="h-4 w-4" /> No files were generated.
      </p>
    );

  return (
    <div className={cx("grid min-w-0 gap-3 md:grid-cols-[180px_minmax(0,1fr)]", className)}>
      <nav aria-label="Files" className="min-w-0">
        <ul className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0">
          {files.map((f) => {
            const active = f.path === file?.path;
            return (
              <li key={f.path} className="shrink-0">
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => setSelected(f.path)}
                  className={cx(
                    "w-full truncate rounded-ctl px-2.5 py-1.5 text-left font-mono text-[12.5px]",
                    active ? "bg-signal-dim text-signal-text" : "text-ink-mute hover:bg-inset hover:text-ink"
                  )}
                  title={f.path}
                >
                  {f.path}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      {file && <CodeBlock code={file.content} title={file.path} lineNumbers maxHeight={520} className="min-w-0" />}
    </div>
  );
}

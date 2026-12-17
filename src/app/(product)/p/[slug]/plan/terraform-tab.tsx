"use client";
/** The draft and, where available, the selected environment’s actual deployed bundle. */
import { useEffect, useMemo, useState } from "react";
import { FileCode2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { CodeBlock } from "@/components/ui/code-block";
import { Skeleton } from "@/components/ui/skeleton";
import type { Loadable } from "@/lib/client/api";
import { useEnvironmentPreview, type PlanExportFile, type PlanExportResponse } from "@/lib/client/plan-release-plan";
import type { Environment } from "@/lib/domain/types";
import { cx } from "@/lib/format";

export function TerraformTab({ env, manifestHash }: { env: Environment; manifestHash: string }) {
  const draft = useEnvironmentPreview(env.id, manifestHash);
  const deployed = useEnvironmentPreview(env.id, undefined, env.deployedRevisionId);

  return <div className="flex min-w-0 flex-col gap-8">
    <ExportSection title="Draft files" response={draft} environmentName={env.name} />
    {env.deployedRevisionId && <ExportSection title="Deployed files" response={deployed} environmentName={env.name} />}
  </div>;
}

function ExportSection({ title, response, environmentName }: { title: string; response: Loadable<PlanExportResponse>; environmentName: string }) {
  if (response.loading && !response.data) return <Skeleton height={160} className="mt-4" />;
  if (response.error) return <Callout tone="err" title={`${title} unavailable`} actions={<Button size="sm" onClick={response.refresh}>Try again</Button>}>
    {response.error.message} {response.error.fix}
  </Callout>;
  if (!response.data) return null;
  const bundle = response.data;
  const label = bundle.provider === "aws" ? "Terraform" : "Infrastructure bundle";
  return <section aria-label={title} className="min-w-0">
    <h2 className="text-[18px] font-semibold leading-6 text-ink sm:text-[20px]">
      {bundle.source.kind === "revision" ? `Deployed revision ${bundle.source.number}` : "Your draft"} · {label}
    </h2>
    <p className="mt-1 text-[14px] leading-6 text-ink-mute">
      {bundle.source.kind === "working" ? bundle.source.note : `This describes what was deployed to ${environmentName}, not current draft edits.`}
    </p>
    {bundle.previewNote && <p className="mt-2 text-sm text-ink-mute">{bundle.previewNote}</p>}
    {bundle.provider === "sandbox" && <p className="text-sm text-ink-mute">Sandbox exports a local Compose approximation, not Terraform or real cloud infrastructure.</p>}
    <FileBrowser files={bundle.files} className="mt-4" />
  </section>;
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

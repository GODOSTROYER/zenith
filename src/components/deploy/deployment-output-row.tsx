import { ExternalLink } from "lucide-react";
import type { Output } from "@/lib/domain/types";
import { reportedHost, rehearsalPreviewHref } from "@/lib/view/serving-address";
import { Chip } from "@/components/ui/chip";
import { CopyButton } from "@/components/ui/copy-button";
import { copyTarget, isSimulated } from "./output-link";

export function DeploymentOutputRow({
  output, envSimulated, deploymentId,
}: {
  output: Output;
  envSimulated: boolean | undefined;
  /** Only supplied for a successfully completed run. */
  deploymentId?: string;
}) {
  const address = output.kind === "url" || output.kind === "hostname";
  const rehearsal = isSimulated(output, envSimulated);
  const preview = rehearsalPreviewHref(output, deploymentId);
  const copy = copyTarget(output, deploymentId);
  const text = address ? (reportedHost(output) ?? output.targetId ?? "Website") : output.label;

  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="break-words font-mono text-[12.5px] text-ink">{text}</p>
        <p className="text-[12px] text-ink-mute">
          {address ? (rehearsal ? "Simulated output · not published" : "Reported address · serving not verified")
            : output.kind}
        </p>
        {!address && output.value !== output.label && <p className="break-all font-mono text-[12px] text-ink-mute">{output.value}</p>}
      </div>
      {rehearsal !== false && <Chip title={rehearsal
        ? "This is a simulated provider output. It does not identify verified live infrastructure."
        : "Checking which provider produced this output."}>{rehearsal ? "simulated" : "checking…"}</Chip>}
      {copy && <CopyButton value={copy.value} what={copy.what} size="sm" variant="ghost" />}
      {preview && <a href={preview} target="_blank" rel="noopener noreferrer"
        className="inline-flex h-7 items-center gap-1.5 rounded-ctl border border-line bg-bg2 px-2.5 text-[12.5px] text-ink hover:border-line-strong">
        Open simulated preview<ExternalLink className="h-3 w-3" aria-hidden="true" />
      </a>}
    </li>
  );
}

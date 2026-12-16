"use client";
/**
 * The left of the project toolbar: where the selected environment runs —
 * provider mark, provider name, mono region, chevron (05, sheet "dashboard
 * components"). It is read-only here: hosting changes go through a plan, from
 * Cloud accounts, so the popover says where it runs and where to change it.
 * Sandbox and LocalStack say "Simulated" (D2).
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, Cloud } from "lucide-react";
import { ProviderMark } from "@/components/marks";
import { Popover } from "@/components/ui/popover";
import { cx } from "@/lib/format";
import { useProjectData } from "./project-context";
import { useShell } from "./shell-context";
import { useProjectHref } from "./use-project-href";
import { environmentHosting } from "./environment-view";
import { TOOLBAR_GROUP } from "./chrome-styles";

export function HostingSelector({ className }: { className?: string }) {
  const { selectedEnv, changesets, selectedEnvId } = useProjectData();
  const { boot } = useShell();
  const href = useProjectHref();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const hosting = environmentHosting(selectedEnv, {
    connections: boot?.connections,
    providers: boot?.providers,
    changeset: changesets[selectedEnvId],
  });

  const mark = hosting.mark ? (
    <ProviderMark provider={hosting.mark} size={18} />
  ) : (
    <Cloud className="h-[18px] w-[18px] shrink-0 text-ink-mute" strokeWidth={1.75} aria-hidden="true" />
  );

  return (
    <Popover
      open={open}
      onClose={close}
      label="Hosting"
      role="dialog"
      align="start"
      width={320}
      trigger={
        <button
          type="button"
          data-tour="hosting"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Hosting: ${hosting.name}${hosting.region ? `, ${hosting.region}` : ""}${hosting.simulated ? ", simulated" : ""}`}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            TOOLBAR_GROUP,
            "min-w-0 gap-2 px-3 text-[14px] lg:gap-2.5 lg:px-3.5 text-ink outline-none",
            "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
            "hover:border-line-strong focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11",
            className
          )}
        >
          {mark}
          <span className="hidden min-w-0 truncate font-medium sm:inline">{hosting.name}</span>
          {hosting.region && <span className="min-w-0 truncate font-mono text-[12.5px] text-ink-mute">{hosting.region}</span>}
          {hosting.simulated && <span className="hidden shrink-0 text-[12px] text-ink-faint lg:inline">Simulated</span>}
          <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-ink-mute" aria-hidden="true" />
        </button>
      }
    >
      <div className="px-4 pt-3 pb-3">
        <div className="flex items-center gap-2.5">
          {mark}
          <p className="text-[14px] font-semibold text-ink">{hosting.name}</p>
          {hosting.region && <p className="font-mono text-[12.5px] text-ink-mute">{hosting.region}</p>}
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-mute">
          {selectedEnv ? `Where ${selectedEnv.name} runs.` : "Where this environment runs."}{" "}
          {hosting.simulated
            ? "Simulated: nothing is provisioned or billed."
            : "Changing it is planned and reviewed before anything moves."}
        </p>
      </div>
      <div className="border-t border-line px-2 py-2">
        <Link
          href={href("cloud-accounts")}
          onClick={close}
          className="flex min-h-10 items-center justify-between gap-2 rounded-ctl px-2.5 text-[14px] font-semibold text-signal-text outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus"
        >
          Change in Cloud accounts
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </Popover>
  );
}

"use client";
/**
 * The environment pill in the project bar and the switcher it opens (24).
 *
 * The pill: a dot (green for production, orange otherwise), the name ("Prod"
 * on phones), a lock when production changes need approval, a chevron. While
 * a canvas panel is open the pill is a plain label without a chevron (37, 60):
 * the panel is about the environment it was opened in.
 *
 * The switcher lists the project's real environments with a state word, where
 * each runs, how many services run there and the running estimate. Selecting
 * one keeps the current view (`setSelectedEnv` rewrites `?env=` in place).
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, ChevronDown, Lock, Plus, X } from "lucide-react";
import { Popover } from "@/components/ui/popover";
import { money } from "@/lib/view/cost";
import { cx } from "@/lib/format";
import type { Environment } from "@/lib/domain/types";
import { storedPreviewReviewAt } from "@/lib/domain/preview-review";
import { PreviewLifetime } from "./preview-lifetime";
import { useProjectData } from "./project-context";
import { useShell } from "./shell-context";
import { useProjectHref } from "./use-project-href";
import {
  deployedNodeCount,
  environmentHosting,
  environmentState,
  isProduction,
  runningMonthlyUsd,
  shortEnvironmentName,
} from "./environment-view";

function Dot({ env, className }: { env: Pick<Environment, "class">; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx("inline-block h-2 w-2 shrink-0 rounded-full", isProduction(env) ? "bg-ok" : "bg-signal", className)}
    />
  );
}

const PILL =
  "inline-flex h-10 min-w-0 shrink-0 items-center gap-1.5 rounded-ctl bg-inset px-2.5 text-[14px] font-medium text-ink lg:gap-2 lg:px-3 " +
  "[@media(pointer:coarse)]:h-11";

export function EnvironmentPill() {
  const { environments, selectedEnv } = useProjectData();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  if (environments.length === 0 || !selectedEnv) return null;

  const locked = isProduction(selectedEnv) && selectedEnv.policies?.approvalRequired;
  const label = (
    <>
      <Dot env={selectedEnv} />
      <span className="hidden max-w-[160px] truncate sm:inline">{selectedEnv.name}</span>
      <span className="max-w-[88px] truncate sm:hidden">{shortEnvironmentName(selectedEnv.name)}</span>
      {locked && <Lock className="h-3.5 w-3.5 shrink-0 text-ink-mute" strokeWidth={2} aria-label="approval required" />}
    </>
  );

  // A panel owns the environment while it is open (37, 60): no switching under it.
  if (params?.get("panel"))
    return (
      <span data-tour="env-pill" className={cx(PILL, "bg-transparent")} title={`Environment: ${selectedEnv.name}`}>
        {label}
      </span>
    );

  return (
    <Popover
      open={open}
      onClose={close}
      label="Environments"
      role="dialog"
      align="start"
      width={360}
      className="py-0"
      trigger={
        <button
          type="button"
          data-tour="env-pill"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Environment: ${selectedEnv.name}${locked ? ", production changes need approval" : ""}. Switch environment`}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            PILL,
            "outline-none transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
            "hover:bg-line focus-visible:ring-2 focus-visible:ring-focus",
            !isProduction(selectedEnv) && "text-signal-text"
          )}
        >
          {label}
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-mute" aria-hidden="true" />
        </button>
      }
    >
      <EnvironmentSwitcher onClose={close} />
    </Popover>
  );
}

/** The popover body of screen 24. */
export function EnvironmentSwitcher({ onClose }: { onClose: () => void }) {
  const { environments, selectedEnvId, setSelectedEnv, changesets, project, deployments } = useProjectData();
  const { boot,error } = useShell();
  const admitted=!!(!error&&project?.workspaceId&&project.workspaceId===boot?.workspace?.id&&
    (boot?.user?.id||boot?.auth?.configured===false)&&["viewer","editor","admin"].includes(boot?.role??""));
  const href = useProjectHref();

  return (
    <div>
      <header className="flex items-center justify-between px-[18px] pt-3.5 pb-2">
        <h2 className="text-[15px] font-semibold text-ink">Environments</h2>
        <button
          type="button"
          aria-label="Close environments"
          onClick={onClose}
          className="inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-mute outline-none hover:bg-inset hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      <ul className="px-2 pb-2">
        {environments.map((env) => {
          const selected = env.id === selectedEnvId;
          const changeset = changesets[env.id];
          const hosting = environmentHosting(env, { connections: boot?.connections, providers: boot?.providers, changeset });
          const count = deployedNodeCount(env, changeset);
          const cost = runningMonthlyUsd(env, changeset);
          const state = environmentState(env,admitted&&env.projectId===project.id?deployments:[]);
          return (
            <li key={env.id}>
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => {
                  if (!selected) setSelectedEnv(env.id);
                  onClose();
                }}
                className={cx(
                  "grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-card px-2.5 py-2.5 text-left outline-none",
                  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
                  "focus-visible:ring-2 focus-visible:ring-focus",
                  selected ? "bg-signal-dim" : "hover:bg-inset"
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Dot env={env} />
                  <span className="truncate text-[14px] font-medium text-ink">{env.name}</span>
                  <span className="shrink-0 text-[12.5px] text-ink-mute">{state}</span>
                </span>
                <span className="flex items-center justify-end">
                  {selected && <Check className="h-4 w-4 text-signal-text" aria-label="selected" />}
                </span>
                <span className="truncate pl-4 text-[12.5px] text-ink-mute">
                  {hosting.name}
                  {count !== undefined && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className="sr-only">, </span>
                      {count} {count === 1 ? "service" : "services"}
                    </>
                  )}
                  {hosting.simulated && <span className="ml-1.5 text-ink-faint">Simulated</span>}
                </span>
                <span className="text-right font-mono text-[12.5px] text-ink tnum">
                  {cost !== undefined ? (
                    <>
                      <span className="font-sans text-ink-faint">est. </span>
                      {money(cost, { perMonth: true })}
                    </>
                  ) : (
                    <span className="font-sans text-ink-faint">—</span>
                  )}
                </span>
                {storedPreviewReviewAt(env) && (
                  <span className="col-span-2 pl-4 text-[12.5px]">
                    <PreviewLifetime environment={env} connection={boot?.connections.find((c) => c.id === env.connectionId)} compact />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line px-2 py-2">
        <Link
          href={href("", { panel: "environment-create" })}
          onClick={onClose}
          className="flex min-h-10 items-center gap-2 rounded-ctl px-2.5 text-[14px] font-semibold text-signal-text outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Create environment
        </Link>
      </div>
    </div>
  );
}

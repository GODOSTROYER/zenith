"use client";

/** A project URL is a bookmark for existing members, never a way to grant project access. */
import { useState } from "react";
import Link from "next/link";
import { Box, Link2, X } from "lucide-react";
import { WORKSPACE_ACCESS_SCOPE } from "@/lib/domain/workspace-access-scope";
import { absoluteUrl, copyText } from "@/lib/client/team-access-sharing";
import { projectPath } from "@/components/shell/destinations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cx } from "@/lib/format";

export interface ShareProjectRef {
  id: string;
  slug: string;
  name: string;
}

export function ShareProjectBody({
  project,
  onClose,
  showHeader = true,
}: {
  project: ShareProjectRef;
  onClose: () => void;
  showHeader?: boolean;
}) {
  return (
    <div className={cx("text-ink", showHeader && "px-5 pt-4")}>
      {showHeader && (
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex min-w-0 items-center gap-2.5 text-[18px] font-semibold leading-7">
            <Link2 className="size-[18px] shrink-0" aria-hidden="true" />
            Project link
          </h2>
          <Button variant="ghost" size="sm" aria-label="Close" onClick={onClose} icon={<X className="size-4" aria-hidden="true" />} />
        </div>
      )}
      <p className="mt-1.5 flex min-w-0 items-center gap-2 text-[14px] text-ink-mute">
        <Box className="size-[15px] shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{project.name}</span>
      </p>
      <RestrictedLink slug={project.slug} />
      <p className="border-t border-line pt-4 text-[13.5px] leading-5 text-ink-mute">{WORKSPACE_ACCESS_SCOPE}</p>
      <Link
        href="/workspace/team"
        onClick={onClose}
        className="mb-5 mt-2 inline-block text-[13.5px] font-semibold text-signal-text underline-offset-4 hover:underline"
      >
        Manage workspace access
      </Link>
    </div>
  );
}

export function RestrictedLink({ slug, className }: { slug: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | { failed: string }>("idle");
  const copy = async () => {
    const url = absoluteUrl(projectPath(slug));
    setState((await copyText(url)) ? "copied" : { failed: url });
  };
  return (
    <div className={cx("mt-5 border-t border-line pt-4 pb-5", className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[14px] font-medium">Restricted link</p>
          <p className="text-[13px] leading-5 text-ink-mute">Copying this link doesn’t grant access.</p>
        </div>
        <Button
          variant="quiet"
          className="shrink-0"
          onClick={() => void copy()}
          icon={<Link2 className="size-4" aria-hidden="true" />}
        >
          {state === "copied" ? "Copied" : "Copy link"}
        </Button>
      </div>
      <span aria-live="polite" className="sr-only">{state === "copied" ? "Project link copied" : ""}</span>
      {typeof state === "object" && (
        <div className="mt-3 space-y-1.5">
          <p className="text-[13px] text-ink-mute">Your browser blocked copying. Select the link:</p>
          <Input readOnly value={state.failed} onFocus={(e) => e.target.select()} aria-label="Project link" />
        </div>
      )}
    </div>
  );
}

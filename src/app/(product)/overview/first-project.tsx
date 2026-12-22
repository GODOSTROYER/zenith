"use client";
/**
 * 02 First sign-in: admins start from GitHub; editors still have a usable
 * project-creation action instead of a disabled primary button.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import Link from "next/link";
import { EmptyHero } from "@/components/ui/empty-hero";
import { WorkspaceEntryArt } from "./workspace-entry-art";
import stage from "./workspace-entry.module.css";
import { ImportGithubButton, NewProjectButton, NEW_PROJECT_HREF, useGithubImportAccess, useNewProjectShortfall } from "./new-project-button";

/** The blueprint gallery lives in onboarding's system step until 03 offers samples. */
export const SAMPLE_PROJECTS_HREF = "/onboarding?step=3";

export function FirstProject() {
  const shortfall = useNewProjectShortfall();
  const importAccess = useGithubImportAccess();
  const [open, setOpen] = useState(false);
  if (shortfall) return <>
    <EmptyHero className={stage.stage} illustration={<WorkspaceEntryArt />} title="No projects shared yet"
      primary={<Button variant="primary" data-tour="get-access" onClick={()=>setOpen(true)}>How to get access</Button>}>
      Your team&rsquo;s projects will appear here when a workspace admin creates one.
    </EmptyHero>
    <Drawer open={open} onClose={()=>setOpen(false)} title="How to get access" footer={<Button block onClick={()=>setOpen(false)}>Done</Button>}>
      <p className="text-sm leading-6 text-ink-mute">Your Viewer role can open projects in this workspace. To create one, ask an owner or admin to change your role to Developer. Access is workspace-wide today.</p>
      <Link className="mt-4 inline-block text-sm font-medium text-signal-text hover:underline" href="/workspace/team">See workspace members</Link>
    </Drawer>
  </>;
  return (
    <EmptyHero
      className={stage.stage}
      illustration={<WorkspaceEntryArt repository={importAccess === "allowed"} />}
      title="Create your first project"
      primary={importAccess === "checking" ? <p role="status" className="text-sm text-ink-mute">Checking your workspace access…</p>
        : importAccess === "allowed" ? <ImportGithubButton size="lg" primary /> : <NewProjectButton size="lg" />}
      footer={importAccess !== "checking" && <div className="space-y-2 text-sm text-ink-mute">
        {importAccess === "restricted" && <p>Ask a workspace admin to import a GitHub repository.</p>}
        <div className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 ${stage.alternatives}`}>
          {importAccess === "allowed" && <Link href={NEW_PROJECT_HREF} className="inline-flex min-h-11 items-center rounded-ctl underline underline-offset-4 hover:text-ink">Start without GitHub</Link>}
          <Link href={SAMPLE_PROJECTS_HREF} className="inline-flex min-h-11 items-center rounded-ctl underline underline-offset-4 hover:text-ink">Explore sample projects</Link>
        </div>
      </div>}
    >
      {importAccess === "allowed" ? <>
        <span className={stage.compactCopy}>Choose your repository and branch. Zenith will inspect the code and show you a draft before you decide whether to deploy.</span>
        <span className={stage.desktopCopy}>Connect a repository. Review its deployment plan before you ship.</span>
      </> : "Keep your app, database and services together in one place."}
    </EmptyHero>
  );
}

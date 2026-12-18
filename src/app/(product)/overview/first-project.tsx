"use client";
/**
 * 02 First sign-in: the workspace has no projects yet. One action — New
 * project — and a way to start from a sample instead (the blueprint picker).
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import Link from "next/link";
import { EmptyHero } from "@/components/ui/empty-hero";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import { ImportGithubButton, NewProjectButton, useNewProjectShortfall } from "./new-project-button";

/** The blueprint gallery lives in onboarding's system step until 03 offers samples. */
export const SAMPLE_PROJECTS_HREF = "/onboarding?step=3";

export function FirstProject() {
  const shortfall = useNewProjectShortfall();
  const [open, setOpen] = useState(false);
  if (shortfall) return <>
    <EmptyHero illustration={<StarterStackIllustration size="lg"/>} title="No projects shared yet"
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
      illustration={<StarterStackIllustration size="lg" />}
      title="Create your first project"
      primary={<div className="flex flex-wrap items-center justify-center gap-2"><NewProjectButton size="lg" /><ImportGithubButton size="lg" /></div>}
      secondary={shortfall ? undefined : { label: "Explore sample projects", href: SAMPLE_PROJECTS_HREF }}
      footer={
        shortfall ? <p className="text-center text-[13.5px] leading-5 text-ink-mute">{shortfall}</p> : undefined
      }
    >
      Keep your app, database and services together in one place.
    </EmptyHero>
  );
}

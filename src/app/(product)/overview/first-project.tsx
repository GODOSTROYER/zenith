"use client";
/**
 * 02 First sign-in: the workspace has no projects yet. One action — New
 * project — and a way to start from a sample instead (the blueprint picker).
 */
import { EmptyHero } from "@/components/ui/empty-hero";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import { NewProjectButton, useNewProjectShortfall } from "./new-project-button";

/** The blueprint gallery lives in onboarding's system step until 03 offers samples. */
export const SAMPLE_PROJECTS_HREF = "/onboarding?step=3";

export function FirstProject() {
  const shortfall = useNewProjectShortfall();
  return (
    <EmptyHero
      illustration={<StarterStackIllustration size="lg" />}
      title="Create your first project"
      primary={<NewProjectButton size="lg" />}
      secondary={shortfall ? undefined : { label: "Explore sample projects", href: SAMPLE_PROJECTS_HREF }}
      footer={
        shortfall ? <p className="text-center text-[13.5px] leading-5 text-ink-mute">{shortfall}</p> : undefined
      }
    >
      Keep your app, database and services together in one place.
    </EmptyHero>
  );
}

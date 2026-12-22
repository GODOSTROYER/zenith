import type { Metadata } from "next";
import Link from "next/link";
import { db, runInStoreScope } from "@/lib/db/store";
import { currentWorkspaceEntryIdentity } from "@/lib/server/workspace";
import { deriveWorkspaceHome } from "@/lib/server/workspace-home-estimate";
import { EmptyHero } from "@/components/ui/empty-hero";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import { PageLayout } from "@/components/flow/page-layout";
import { FirstProject } from "./first-project";
import { LiveRefresh } from "./live-refresh";
import { ProjectsHome } from "./projects-home";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Projects" };

/** Onboarding's first step creates the workspace; nothing else can. */
export const ONBOARDING_HREF = "/onboarding";

const PRIMARY_LINK =
  "ui-button inline-flex h-11 items-center justify-center rounded-ctl bg-signal px-5 text-[14px] font-semibold text-on-signal transition-colors hover:bg-signal-strong";

/**
 * 01 Projects, and 02 First sign-in when the workspace has no projects.
 *
 * `runInStoreScope` is what `route()` is for an API request: on Postgres it
 * prefetches the signed-in caller's workspace slice before the body runs, so
 * the persisted membership read and every read after it see
 * one view that belongs to this person. Everything on the screen is derived
 * here, once, by `deriveWorkspaceHome`; the client parts only filter and lay out.
 */
export default async function OverviewPage() {
  return runInStoreScope(renderOverview);
}

async function renderOverview() {
  // The workspace the browser is in — the same resolution /api uses, so this
  // screen and the shell above it can never be looking at different ones.
  const {workspace,principalId,loginRequired} = await currentWorkspaceEntryIdentity();
  if (!principalId) return (
    <div className="flex min-h-full items-center justify-center bg-canvas px-5 py-16">
      <EmptyHero title={loginRequired ? "Sign in to your workspace" : "Workspace access unavailable"}
        primary={loginRequired ? <Link href="/login?next=%2Foverview" prefetch={false} className={PRIMARY_LINK}>Sign in</Link> : undefined}>
        {loginRequired ? "Sign in again to see projects and import options." : "A workspace admin can help restore access."}
      </EmptyHero>
    </div>
  );

  if (!workspace)
    return (
      <div className="flex min-h-full items-center justify-center bg-canvas px-5 py-16">
        <EmptyHero
          illustration={<StarterStackIllustration size="lg" />}
          title="Set up your workspace"
          primary={
            <Link href={ONBOARDING_HREF} className={PRIMARY_LINK}>
              Set up Zenith
            </Link>
          }
        >
          Create your own workspace, or ask an admin for an invitation.
        </EmptyHero>
      </div>
    );

  const home = deriveWorkspaceHome(db(), workspace.id);

  if (home.projects.length === 0)
    return (
      <div className="flex min-h-full items-center justify-center overflow-y-auto bg-canvas px-5 py-16">
        <LiveRefresh />
        <FirstProject expectedWorkspaceId={workspace.id} />
      </div>
    );

  return (
    <div className="h-full overflow-y-auto">
      <LiveRefresh />
      <PageLayout width="view">
        <ProjectsHome expectedWorkspaceId={workspace.id} expectedPrincipalId={principalId} projects={home.projects} recent={home.recent} fallbackLabels={home.fallbackLabels} />
      </PageLayout>
    </div>
  );
}

"use client";
/**
 * 01 Projects: the header (title, search, grid / list, New project), the
 * project cards and the workspace's recent deployments.
 *
 * Everything shown arrives already derived (`deriveWorkspaceHome`, on the
 * server); this component owns only the search text and the view toggle.
 */
import Link from "next/link";
import { useShellOptional } from "@/components/shell/shell-context";
import { useMemo, useState } from "react";
import { LayoutGrid, List } from "lucide-react";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { FLAT_FALLBACK_LABEL } from "@/components/cost/cost-provenance";
import { ProjectCard } from "@/components/workspace/project-card";
import { ProjectCardRow } from "@/components/workspace/project-card-row";
import { RecentDeployments } from "@/components/workspace/recent-deployments";
import { useProjectsView, type ProjectsView } from "@/lib/client/workspace-home-view";
import type { HomeProject, RecentDeployment } from "@/lib/view/workspace-home-model";
import { useResumableGithubProjects } from "@/lib/client/resumable-github-projects";
import { ImportGithubButton, NewProjectButton, useWorkspaceFirstEntryAccess } from "./new-project-button";
import { filterProjects } from "./rows";

export interface ProjectsHomeProps {
  expectedWorkspaceId?: string;
  expectedPrincipalId?: string;
  projects: HomeProject[];
  recent: RecentDeployment[];
  /** flat-rate fallback provenance; when present the chip shows once */
  fallbackLabels: string[];
}

const VIEW_OPTIONS = [
  {
    value: "grid" as const,
    title: "Grid",
    label: (
      <span className="inline-flex items-center">
        <LayoutGrid aria-hidden="true" className="h-4 w-4" />
        <span className="sr-only">Grid</span>
      </span>
    ),
  },
  {
    value: "list" as const,
    title: "List",
    label: (
      <span className="inline-flex items-center">
        <List aria-hidden="true" className="h-4 w-4" />
        <span className="sr-only">List</span>
      </span>
    ),
  },
];

export function ProjectsHome(props:ProjectsHomeProps) {
  const {expectedWorkspaceId,expectedPrincipalId}=props;
  const shell=useShellOptional(),boot=shell?.boot,access=useWorkspaceFirstEntryAccess(expectedWorkspaceId);
  const principal=boot?.user?.id??(boot?.auth?.configured===false&&boot.auth.localDemo===true&&boot.user===null?"local":undefined);
  const same=Boolean(expectedWorkspaceId && expectedPrincipalId && principal===expectedPrincipalId && boot?.workspace.id===expectedWorkspaceId);
  if(!same || !["admin","editor","viewer"].includes(access.state)){
    return <section aria-labelledby="projects-access-heading" className="mx-auto max-w-md space-y-3 py-14">
      <h1 id="projects-access-heading" className="text-xl font-semibold">Project access</h1>
      <p role="status" className="text-sm text-ink-mute">{access.state==="checking"?"Checking access to your projects…":"Project access could not be confirmed."}</p>
      {access.state!=="checking"&&<Link href="/overview" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-signal-text underline" onClick={e=>{e.preventDefault();window.location.reload();}}>Reload project list</Link>}
      {access.signInHref&&<Link href={access.signInHref} className="ml-4 inline-flex min-h-11 items-center underline">Sign in again</Link>}
    </section>;
  }
  return <ProjectsHomeBoard key={JSON.stringify([expectedWorkspaceId,expectedPrincipalId,access.state])} {...props} admin={access.state==="admin"}/>;
}
function ProjectsHomeBoard({projects,recent,fallbackLabels,expectedWorkspaceId,admin}:ProjectsHomeProps & {admin:boolean}){
  const resumable=useResumableGithubProjects(expectedWorkspaceId,admin,projects);
  const [query, setQuery] = useState("");
  const [view, setView] = useProjectsView();
  const shown = useMemo(() => filterProjects(projects, query), [projects, query]);

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-4 sm:flex-nowrap">
        <h1 className="app-page-title min-w-0 flex-1">Projects</h1>
        <div className="order-3 flex w-full min-w-0 items-center gap-3 sm:order-2 sm:w-auto">
          <SearchField
            label="Search projects"
            value={query}
            onValueChange={setQuery}
            showShortcut
            focusOnSlash
            className="min-w-0 flex-1 sm:w-[222px] sm:flex-none"
          />
          <SegmentedControl<ProjectsView>
            label="Show projects as"
            options={VIEW_OPTIONS}
            value={view}
            onChange={setView}
            className="h-10 shrink-0"
          />
        </div>
        <div className="order-2 flex flex-wrap items-center gap-2 sm:order-3"><ImportGithubButton expectedWorkspaceId={expectedWorkspaceId} /><NewProjectButton expectedWorkspaceId={expectedWorkspaceId} /></div>
      </header>

      {fallbackLabels.length > 0 && (
        <p className="mt-4">
          <Chip tone="warn" title={fallbackLabels.join(" ")}>
            {FLAT_FALLBACK_LABEL}
          </Chip>
        </p>
      )}

      {shown.length === 0 ? (
        <p className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-line px-5 py-4 text-[14px] text-ink-mute sm:mt-10">
          <span className="min-w-0 break-words">No projects match &ldquo;{query.trim()}&rdquo;</span>
          <Button variant="link" onClick={() => setQuery("")}>
            Clear
          </Button>
        </p>
      ) : view === "grid" ? (
        <ul aria-label="Projects" className="mt-6 grid grid-cols-1 gap-3 sm:mt-10 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {shown.map((p) => (
            <li key={p.id} className="min-w-0">
              <ProjectCard project={p} resumeGithub={resumable.has(p.id)} />
            </li>
          ))}
        </ul>
      ) : (
        <ul aria-label="Projects" className="mt-6 border-t border-line sm:mt-10">
          {shown.map((p) => (
            <ProjectCardRow key={p.id} project={p} resumeGithub={resumable.has(p.id)} />
          ))}
        </ul>
      )}

      <RecentDeployments deployments={recent} className="mt-12 sm:mt-20" />
    </>
  );
}

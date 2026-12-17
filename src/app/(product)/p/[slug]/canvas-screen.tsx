"use client";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyHero } from "@/components/ui/empty-hero";
import { StarterStackIllustration } from "@/components/marks";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { CanvasPanelHost } from "@/components/canvas/panel-host";
import { SystemMapLoader } from "@/components/map/system-map-loader";
import { useProjectData } from "@/components/shell/project-context";
import { useProjectHref } from "@/components/shell/use-project-href";

/**
 * Composition of the canvas page. The graph (with its tools, which need the
 * React Flow instance) is `SystemMap`; the panel host sits over it. An empty
 * project gets the first-run hero instead of an empty graph (02/04).
 */
export function CanvasScreen() {
  const { project } = useProjectData();
  const href = useProjectHref();
  const router = useRouter();
  const { panel } = usePanelRoute();
  const m = project.workingManifest;
  const empty = m.services.length + m.resources.length + m.routes.length === 0;

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {empty && panel !== "simulate" ? (
        <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-6">
          <EmptyHero
            illustration={<StarterStackIllustration size="lg" />}
            title="Add your first service"
            headingLevel={1}
            primary={
              <Button variant="primary" onClick={() => router.push(href("setup"))} icon={<Plus className="h-4 w-4" aria-hidden="true" />}>
                Add your first service
              </Button>
            }
          >
            {project.name} has nothing in it yet. Connect a repository, run a container or start from a template — the
            canvas draws it as soon as it exists.
          </EmptyHero>
        </div>
      ) : (
        <SystemMapLoader />
      )}
      <CanvasPanelHost />
    </div>
  );
}

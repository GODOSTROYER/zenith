import { q } from "@/lib/db/store";
import { currentRequest, demoActor, json, route, scopedProject, workspaceRole } from "@/lib/server/context";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { githubImportScope } from "@/lib/view/github-import-scope";

export const dynamic = "force-dynamic";

/** Scope before reading; never build the general dashboard/bootstrap payload. */
export const GET = route<{ id: string }>(async (_request, { id }) => {
  const project = scopedProject(id);
  const state = currentRequest();
  const configured = isSupabaseConfigured();
  const role = configured && !state?.user ? null : state?.member?.role ?? workspaceRole(demoActor());
  return json(githubImportScope(project, q.environmentsOf(project.id), role, configured));
});

/**
 * Deploys (server half): reads the install-level facts the management-mode
 * panel shows — execution-plane readiness for AWS and what blocks the managed
 * platform for this caller — and hands them to the client workspace
 * (deploys-workspace.tsx), which owns the environment selection and history.
 *
 * Nothing here is invented: readiness is `executionPlaneReadiness`, the same
 * source as the Execution readiness page (and, like it, shown to editors and
 * admins only, because it names this installation's settings); the managed
 * blockers are the sentences `connection.createZenith` refuses with.
 */
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { ModeServerStatus, ReadinessGap } from "@/components/deploy/management-mode-panel";
import type { ActionContext } from "@/lib/actions/core";
import type { Actor } from "@/lib/domain/types";
import { DeploysWorkspace } from "./deploys-workspace";

export const dynamic = "force-dynamic";

const CHECK_LABELS: Record<string, string> = {
  provider: "Routable provider",
  platform_store: "Platform control store",
  platform_schema: "Platform schema",
  temporal: "Temporal",
  control_signing_key: "Control signing key (JWK)",
  oidc_signing_key: "OIDC signing key (JWK)",
  oidc_issuer: "Public OIDC issuer",
  drivers: "Resource drivers",
  readiness: "Readiness check",
};

async function loadModeStatus(): Promise<ModeServerStatus | undefined> {
  try {
    const [{ runInStoreScope, db }, { getSessionUser }, { isSupabaseConfigured }, { currentWorkspace }, { demoActor }, { roleOf, WORKSPACE_ROLE_RANK }, { executionPlaneReadiness }, { managedPlatformBlockers }, { publicData }] = await Promise.all([
      import("@/lib/db/store"),
      import("@/lib/auth/session"),
      import("@/lib/supabase/env"),
      import("@/lib/server/workspace"),
      import("@/lib/server/actor"),
      import("@/lib/actions/core"),
      import("@/lib/bridge/readiness"),
      import("@/lib/actions/defs/connection-lifecycle"),
      import("@/app/(product)/platform/_lib/read-models"),
    ]);
    return await runInStoreScope(async () => {
      const user = await getSessionUser();
      if (!user && isSupabaseConfigured()) return undefined;
      const workspace = await currentWorkspace();
      if (!workspace) return undefined;
      let actor: Actor = demoActor();
      if (user) {
        // Read-only: `currentWorkspace` already joined the signed-in user.
        const email = user.email.toLowerCase();
        const member = db().members.find((m) => m.workspaceId === workspace.id && (m.id === user.id || m.email.toLowerCase() === email));
        actor = { type: "user", id: member?.id ?? user.id, name: member?.name ?? user.name };
      }
      const ctx: ActionContext = { workspaceId: workspace.id, actor };
      const canSeeReadiness = WORKSPACE_ROLE_RANK[roleOf(actor, workspace.id)] >= WORKSPACE_ROLE_RANK.editor;
      const [readiness, blockers] = await Promise.all([
        canSeeReadiness ? executionPlaneReadiness("aws") : Promise.resolve(undefined),
        managedPlatformBlockers(ctx),
      ]);
      const aws: ModeServerStatus["aws"] = readiness
        ? {
            visible: true,
            ready: readiness.ready,
            checkedAt: readiness.checkedAt,
            failing: readiness.checks.filter((c) => !c.ok).map((c): ReadinessGap => ({ id: c.id, label: CHECK_LABELS[c.id] ?? c.id, detail: c.detail, fix: c.fix })),
          }
        : { visible: false };
      return publicData({ aws, managed: { blockers } });
    });
  } catch (error) {
    // Next's own control flow (redirect to sign-in, not found) must propagate.
    if (typeof (error as { digest?: unknown } | null)?.digest === "string" && (error as { digest: string }).digest.startsWith("NEXT_")) throw error;
    // The panel says it could not read the status; it never guesses.
    return undefined;
  }
}

export default async function DeploysPage() {
  const modeStatus = await loadModeStatus();
  return (
    <Suspense fallback={<div className="product-page"><Skeleton height={280} /></div>}>
      <DeploysWorkspace modeStatus={modeStatus} />
    </Suspense>
  );
}

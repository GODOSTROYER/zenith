import type { AnyManifest, CloudConnection, Environment } from "@/lib/domain/types";
import { isServerless } from "@/lib/serverless";
import { anySupabaseVariableSet, demoModeFlag } from "@/lib/supabase/env";

/** An explicit file-backed local demo, never an AWS beta, hosted install, or authenticated project. */
export function explicitLocalDemo(): boolean {
  return (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") &&
    demoModeFlag() === "on" && !anySupabaseVariableSet() && !isServerless() &&
    (process.env.ZENITH_STORE ?? "file") === "file" &&
    (!process.env.ZENITH_BETA_PROFILE || process.env.ZENITH_BETA_PROFILE === "off") &&
    (!process.env.ZENITH_HOSTED_MODE || process.env.ZENITH_HOSTED_MODE === "0");
}

/** This simulator covers the whole environment. Don't label mixed placements as Sandbox. */
export function isLocalSandboxScope(
  workspaceId: string,
  env: Pick<Environment, "class" | "connectionId" | "target">,
  connection: Pick<CloudConnection, "id" | "workspaceId" | "provider"> | undefined,
  manifest: AnyManifest,
): boolean {
  return env.class === "sandbox" && connection?.id === env.connectionId &&
    connection.workspaceId === workspaceId && connection.provider === "sandbox" &&
    (!env.target || env.target.provider === "sandbox") &&
    (manifest.version === 1 ||
      ((!manifest.placement || manifest.placement.provider === "sandbox") &&
       Object.values(manifest.nodePlacement ?? {}).every(p => p.provider === "sandbox") &&
       !manifest.native?.length && !manifest.functions?.length));
}

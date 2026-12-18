import { anySupabaseVariableSet, demoModeFlag } from "@/lib/supabase/env";

/** Only the explicit auth-off demo gets the in-browser fixture. */
export function githubStagingFixtureEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return demoModeFlag(env) === "on" && !anySupabaseVariableSet(env);
}

/**
 * Production wiring for the web side of coding-agent runs (PROD-MACH-06): the
 * platform control store, GitHub source resolution (pins a commit, downloads
 * nothing) and the Temporal launcher. The web process holds no model key and
 * does no agent work; the execution worker runs the steps.
 *
 * Deliberately no `modelConfigured` check here: `ANTHROPIC_API_KEY` lives on the
 * execution worker only, and the web process cannot see the worker's
 * environment. A run started while the worker has no key is recorded, and the
 * worker's first step fails it fast with the stop reason `model_not_configured`
 * (no repository read, resumable once the key is set), which the run page
 * explains in plain words.
 */
import { platformDb } from "@/lib/controlplane/db/open";
import { createGithubSource } from "./github-source";
import { temporalRunLauncher } from "./launcher";
import type { AgentControlDeps } from "./service";
import { platformRunStore } from "./store";

export async function codingAgentControl(): Promise<AgentControlDeps> {
  return { store: platformRunStore(await platformDb()), resolveSource: createGithubSource({ db: platformDb }).resolve, launcher: temporalRunLauncher() };
}

export async function codingAgentStore() {
  return platformRunStore(await platformDb());
}

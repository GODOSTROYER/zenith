/**
 * Pure helpers for the Create environment panel (25). React-free so they can
 * be unit tested.
 *
 * Every environment made here is `staging` class: "Copy Production" through
 * `env.clone` would make a second production environment, so a copy is an
 * `env.create` that carries the source's hosting, region, budget and approval
 * policy explicitly. Data and secrets are never copied — nothing can copy them.
 */
import { contentHash, type Environment } from "@/lib/domain/types";
import { slugify, uniqueName } from "@/lib/importers/types";

export type CreateStart = "copy" | "blank";

/** What `env.create` takes (its zod schema in `src/lib/actions/defs/env.ts`). */
export interface EnvCreateInput {
  name: string;
  class: "staging";
  connectionId?: string;
  region?: string;
  copySource?: { environmentId: string; expectedSettingsHash: string };
}

/** The form as the operator left it. */
export interface CreateEnvForm {
  name: string;
  connectionId: string;
  region: string;
}

export const DEFAULT_ENV_NAME = "qa";

/** "qa", or "qa-2" when the project already has a "qa" — the same rule env.create applies. */
export function suggestEnvName(taken: readonly string[]): string {
  return uniqueName(DEFAULT_ENV_NAME, taken);
}

export interface NameCheck {
  /** the name env.create will store */
  slug: string;
  /** why the name cannot be used; the primary is disabled with this */
  error?: string;
  /** shown when the stored name differs from what was typed */
  note?: string;
}

/**
 * The name exactly as `env.create` would store it (`slugify` then
 * `uniqueName`). Where the action would quietly rename a duplicate to "-2",
 * the panel refuses instead, so the operator never gets a name they did not
 * pick.
 */
export function checkEnvName(raw: string, taken: readonly string[]): NameCheck {
  const typed = raw.trim();
  if (!typed) return { slug: "", error: "Give the environment a name." };
  const slug = slugify(typed, "");
  if (slug.length < 2)
    return { slug, error: "Use at least two letters or digits, starting with a letter." };
  if (taken.includes(slug))
    return { slug, error: `This project already has an environment named "${slug}". Pick another name.` };
  return { slug, note: slug !== typed ? `It will be saved as "${slug}" — lowercase letters, digits and dashes.` : undefined };
}

/** What "Copy" copies from: Production, or the selected environment when there is none. */
export function copySourceOf(environments: readonly Environment[], selectedEnvId?: string): Environment | undefined {
  return (
    environments.find((e) => e.class === "production") ??
    environments.find((e) => e.id === selectedEnvId) ??
    environments[0]
  );
}

/** "Copy Production" / "Copy staging". */
export function copyLabel(source: Environment | undefined): string {
  if (!source) return "Copy";
  return source.class === "production" ? "Copy Production" : `Copy ${source.name}`;
}

/** Only fields explicitly copied, never the deployed revision, credentials or data. */
export function environmentCopyHash(source: Environment): string {
  return contentHash({ projectId: source.projectId, environmentId: source.id, class: source.class, name: source.name,
    connectionId: source.connectionId, region: source.region, budget: source.policies.budgetUsdMonthly,
    approval: source.policies.approvalRequired });
}

/** The `env.create` input for the form. `class` is always "staging". */
export function buildCreateInput(start: CreateStart, form: CreateEnvForm, source?: Environment): EnvCreateInput {
  const input: EnvCreateInput = {
    name: slugify(form.name.trim(), "") || form.name.trim(),
    class: "staging",
    ...(form.connectionId ? { connectionId: form.connectionId } : {}),
    ...(form.region ? { region: form.region } : {}),
  };
  if (start === "copy" && source) {
    input.copySource = { environmentId: source.id, expectedSettingsHash: environmentCopyHash(source) };
  }
  return input;
}

/** Hosting and region the form starts with (or resets to on switching start). */
export function initialPlacement(
  start: CreateStart,
  source: Environment | undefined,
  connections: readonly { id: string; region: string; usable: boolean }[]
): { connectionId: string; region: string } {
  if (start === "copy" && source) return { connectionId: source.connectionId, region: source.region };
  const first = connections.find((c) => c.usable) ?? connections[0];
  return { connectionId: first?.id ?? "", region: first?.region ?? "" };
}

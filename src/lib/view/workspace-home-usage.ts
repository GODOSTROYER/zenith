/**
 * Usage (06) and the cost half of Usage & billing (42) — pure helpers over the
 * workspace-home derivation (`deriveWorkspaceHome`). No React, no store.
 *
 * Every dollar here is an infrastructure estimate (PLAN D2): callers keep the
 * "est." / "Monthly estimate" wording and the Simulated label. Nothing here is
 * an invoice — the plan and receipts are `workspace-home-billing.ts`.
 */
import type { EnvironmentCost, HomeProject, HostingView } from "./workspace-home-estimate";
import { money } from "./cost";

/** One of three token fills; the largest project gets the accent, the rest greys (06). */
export type UsageTone = "signal" | "mute" | "faint";

/** The bar fill and the row dot share one class per tone, so the dot always matches its segment. */
export const USAGE_TONE_FILL: Record<UsageTone, string> = {
  signal: "bg-signal",
  mute: "bg-ink-mute",
  faint: "bg-line-strong",
};

/**
 * Colour per project id: the costliest project takes `signal`, the next `mute`,
 * every other one `faint` — and so does any project that costs nothing (it has
 * no segment to match). Ties keep the list order.
 */
export function projectTones(projects: readonly Pick<HomeProject, "id" | "monthlyUsd">[]): Map<string, UsageTone> {
  const ranked = projects
    .map((p, i) => ({ id: p.id, usd: p.monthlyUsd, i }))
    .sort((a, b) => b.usd - a.usd || a.i - b.i);
  const tones = new Map<string, UsageTone>();
  let paid = 0;
  for (const p of ranked) {
    if (p.usd <= 0) {
      tones.set(p.id, "faint");
      continue;
    }
    tones.set(p.id, paid === 0 ? "signal" : paid === 1 ? "mute" : "faint");
    paid += 1;
  }
  return tones;
}

export interface UsageSegment {
  label: string;
  value: number;
  tone: UsageTone;
  display: string;
}

/** StackBar segments, in list order, one per project that costs something. */
export function usageSegments(projects: readonly Pick<HomeProject, "id" | "name" | "monthlyUsd">[]): UsageSegment[] {
  const tones = projectTones(projects);
  return projects
    .filter((p) => p.monthlyUsd > 0)
    .map((p) => ({ label: p.name, value: p.monthlyUsd, tone: tones.get(p.id) ?? "faint", display: `est. ${money(p.monthlyUsd, { perMonth: true })}` }));
}

/** "5 services", "1 service", "No services" — services + resources Zenith manages. */
export function servicesLabel(count: number): string {
  if (count <= 0) return "No services";
  return `${count} service${count === 1 ? "" : "s"}`;
}

/** 06 "Monthly estimate" cell: "$65", "$7.50"; nothing deployed reads "$0/mo" as drawn. */
export function monthlyCell(usd: number): string {
  return usd > 0 ? money(usd) : money(0, { perMonth: true });
}

/** "Web, API, worker and Postgres" — an English list. */
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "Orbit's", "Atlas's". */
export function possessive(name: string): string {
  return `${name}’s`;
}

/**
 * The footnote sentences under both cost lists, from real data:
 * "Orbit’s external PostgreSQL database is billed separately." per project with
 * referenced resources, then the draft rule.
 */
export function usageFootnotes(projects: readonly Pick<HomeProject, "name" | "billedSeparately">[]): string[] {
  const notes = projects
    .filter((p) => p.billedSeparately.length > 0)
    .map((p) => {
      const many = p.billedSeparately.length > 1;
      return `${possessive(p.name)} external ${joinList(p.billedSeparately)} ${many ? "are" : "is"} billed separately.`;
    });
  return [...notes, "Draft changes are excluded until deployed."];
}

/** "$12 of it is simulated (not billed)" — null when nothing is simulated. */
export function simulatedNote(simulatedUsd: number): string | null {
  return simulatedUsd > 0 ? `${money(simulatedUsd)} of it is simulated (not billed)` : null;
}

/** "Production", "Staging" — environment names as a title. */
export function envTitle(name: string): string {
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

/** The provider as a phrase: "Zenith hosting", "Sandbox", "AWS". */
export function providerPhrase(hosting: Pick<HostingView, "label" | "provider">): string {
  return hosting.provider === "zenith" ? "Zenith hosting" : hosting.label;
}

/**
 * 42 s1 row sub-line: "Zenith · Production". A project with more than one
 * environment names how many ("Sandbox · 2 environments"); none reads "No environments".
 */
export function projectSubline(p: Pick<HomeProject, "hosting" | "environments" | "nodeCount">): string {
  if (p.nodeCount === 0 && p.environments.every((e) => !e.deployed)) return servicesLabel(0);
  const where = p.environments.length === 0 ? "No environments" : p.environments.length === 1 ? envTitle(p.environments[0].name) : `${p.environments.length} environments`;
  return p.hosting ? `${p.hosting.label} · ${where}` : where;
}

/** 42 s2 crumb: ["Production · Zenith", "us-east-1"] (joined with " / "). */
export function environmentCrumb(env: Pick<EnvironmentCost, "name" | "hosting" | "region">): [string, string] {
  return [`${envTitle(env.name)} · ${env.hosting.label}`, env.region];
}

/** "Web, API, worker, Postgres and Redis" — what an environment runs, from its cost lines. */
export function servicesSentence(env: Pick<EnvironmentCost, "lines">): string {
  return joinList(env.lines.map((l) => l.label));
}

/** "No changes waiting for deployment." / "3 changes waiting for deployment". */
export function draftChangesSentence(count: number): string {
  if (count <= 0) return "No changes waiting for deployment.";
  return `${count} change${count === 1 ? "" : "s"} waiting for deployment`;
}

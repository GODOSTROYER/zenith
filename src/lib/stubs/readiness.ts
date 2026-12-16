/**
 * Readiness stubs — slice S4 (49 Deployment readiness), also S10 (60/62
 * release simulation) and the blocked reason on 04b.
 *
 * Every piece exists separately — `deploy.plan` (blocked, warnings,
 * requiresApproval), `validateManifest`, security findings, secret presence
 * (`GET /api/secrets`), drift — but nothing composes them into one release
 * check list. `/platform/readiness` is install readiness, not this.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW } from "./example";

export type ReadinessKind = "secret" | "drift" | "validation" | "security" | "budget" | "connection" | "provider";

export interface ReadinessFix {
  label: string;
  /** a screen to open (variables panel, drift page) */
  href?: string;
  /** or an action to plan */
  action?: { actionId: string; input: unknown };
}

export interface ReadinessCheck {
  id: string;
  kind: ReadinessKind;
  status: "pass" | "attention" | "blocker";
  /** "Missing API secret" */
  title: string;
  /** "The API needs APP_TOKEN to start." */
  detail: string;
  /** where the verdict came from, shown with the check ("Checked against the secret store") */
  source: string;
  fix?: ReadinessFix;
}

export interface ReadinessReport {
  environmentId: string;
  checks: ReadinessCheck[];
  attentionCount: number;
  blockerCount: number;
  checkedAt: string;
}

const check = readStub(
  {
    id: "readiness.check",
    kind: "read",
    summary:
      "GET /api/environments/[id]/readiness: one release check list for the draft against an environment — deploy.plan blocked/warnings, validateManifest issues, security findings, secret references missing from the secret store, drift on the target, budget headroom, connection and provider availability — each with status, title, sentence, source and a fix (screen or action). Alias: releases.checks (60, 62).",
    screens: ["49", "04b", "60", "62"],
    replaceWith: "deploy.plan (src/lib/actions/defs/deploy.ts) + validateManifest (src/lib/domain/graph.ts) + findings + GET /api/secrets + GET /api/environments/[id]/drift",
    label: "Example checks — run the plan to see this draft's checks",
  },
  (projectId: string, environmentId: string, opts: { projectSlug?: string; now?: string } = {}): ReadinessReport => {
    const slug = opts.projectSlug ?? projectId;
    const checks: ReadinessCheck[] = [
      {
        id: "secret:APP_TOKEN",
        kind: "secret",
        status: "attention",
        title: "Missing API secret",
        detail: "The API needs APP_TOKEN to start.",
        source: "Checked against the secret store",
        fix: { label: "Fix", href: `/p/${slug}?panel=service&tab=variables` },
      },
      {
        id: "drift:LOG_LEVEL",
        kind: "drift",
        status: "attention",
        title: "API logging changed",
        detail: "Someone changed LOG_LEVEL from info to debug in Production.",
        source: "Drift check on the running environment",
        fix: { label: "Review", href: `/p/${slug}/plan/drift` },
      },
      { id: "validation", kind: "validation", status: "pass", title: "Manifest is valid", detail: "Every service and connection is complete.", source: "Manifest validation" },
      { id: "security", kind: "security", status: "pass", title: "No security findings", detail: "No plaintext secrets or open production policies.", source: "Security rules" },
      { id: "budget", kind: "budget", status: "pass", title: "Within budget", detail: "The new estimate stays under this environment's budget.", source: "Environment budget" },
      { id: "connection", kind: "connection", status: "pass", title: "Hosting account verified", detail: "Zenith can deploy to this environment.", source: "Connection check" },
    ];
    return {
      environmentId,
      checks,
      attentionCount: checks.filter((c) => c.status === "attention").length,
      blockerCount: checks.filter((c) => c.status === "blocker").length,
      checkedAt: opts.now ?? EXAMPLE_NOW,
    };
  }
);

export const readiness = { check } as const;

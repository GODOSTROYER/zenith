/**
 * D3: the three ways Zenith can run an environment, in plain language.
 *
 * Pure data with no server imports, so the plan (`env.setManagementMode`), the
 * selector, the Deploys panel and the placement result all read the same
 * sentences. `src/lib/actions/defs/env-target.ts` re-exports it.
 */
import type { ManagementMode } from "./types";

export interface ModeInfo {
  mode: ManagementMode;
  title: string;
  /** one short label for chips and badges */
  short: string;
  summary: string;
  tradeoffs: string[];
  prerequisites: string[];
  /** what a deploy does in this mode, for the Deploys panel */
  onDeploy: string;
}

export const MANAGEMENT_MODE_ORDER: readonly ManagementMode[] = ["manual", "zenith_managed", "fully_managed"];

/** Plain-language descriptions, shared by the plan and the selector UI. */
export const MANAGEMENT_MODES: Record<ManagementMode, ModeInfo> = {
  manual: {
    mode: "manual",
    title: "Manual",
    short: "Manual",
    summary: "Zenith writes the exact OpenTofu workspace it would apply. You download it and run it yourself.",
    tradeoffs: [
      "Zenith never touches your cloud and holds no credentials.",
      "You run plan and apply, keep the state file, and handle drift and rollbacks yourself.",
    ],
    prerequisites: ["OpenTofu 1.8 or newer on your machine.", "Credentials for the target cloud in your own shell."],
    onDeploy: "Zenith does not deploy this environment. Download the OpenTofu workspace and run tofu init, plan and apply yourself.",
  },
  zenith_managed: {
    mode: "zenith_managed",
    title: "Zenith-managed (your cloud)",
    short: "Zenith-managed",
    summary: "Zenith deploys into your own cloud account through observe and deploy IAM roles you grant it.",
    tradeoffs: [
      "Resources and the bill stay in your account. Zenith plans, applies, verifies and rolls back.",
      "You create the IAM roles and can revoke them at any time.",
    ],
    prerequisites: [
      "An AWS connection with observe and deploy roles (Platform → Connections → AWS).",
      "A ready execution plane on this installation: Temporal, the control signing key (JWK), the OIDC signing key (JWK) and a public OIDC issuer.",
    ],
    onDeploy: "Deploys run as workflows in your AWS account through the roles you granted, once the connection is verified and the execution plane is ready.",
  },
  fully_managed: {
    mode: "fully_managed",
    title: "Fully Zenith-managed",
    short: "Fully managed",
    summary: "Zenith hosts it on Zenith's own infrastructure. Nothing is granted from your cloud.",
    tradeoffs: [
      "Least setup: no cloud account, roles or keys of yours.",
      "Runs on Zenith's managed cluster in per-environment namespaces, and Zenith bills for it.",
    ],
    prerequisites: [
      "A workspace admin, signed in as a person, enables the managed platform (Settings → Connections).",
      "The operator's managed cluster settings (ZENITH_MANAGED_*) on this installation.",
    ],
    onDeploy: "Deploys run on Zenith's managed cluster through the workspace's managed-platform connection.",
  },
};

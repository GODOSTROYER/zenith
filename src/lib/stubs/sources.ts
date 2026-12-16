/**
 * Source (GitHub push) stubs — automatic deploys: slice S6 (17 Configuration);
 * pushes and deliveries: slice S8 (45 Source activity).
 *
 * The project's repository binding is real
 * (`GET /api/platform/v1/github/project-source`). The GitHub webhook accepts
 * only installation events (`src/lib/sources/github/webhook.ts`), so there are
 * no pushes, no deliveries and no automatic deploys. The repository list lives
 * in `github.installation` (alias sources.listRepositories).
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, exampleSha, minutesAgo, seeded } from "./example";

export interface AutoDeploySettings {
  enabled: boolean;
  /** "team/atlas-api" */
  repository: string;
  branch: string;
  /** environment a push deploys to */
  environmentId?: string;
  /** per service when set; otherwise the project's source */
  serviceId?: string;
}

export type PushStatus = "delivered" | "skipped" | "failed";

export interface Push {
  deliveryId: string;
  /** "GH-481" */
  displayId: string;
  /** commit title ("Update API responses") */
  message: string;
  sha: string;
  branch: string;
  author: string;
  at: string;
  status: PushStatus;
  /** why skipped or failed ("The delivery timed out.") */
  reason?: string;
  deploymentId?: string;
}

export interface PushPage {
  pushes: Push[];
  nextCursor?: string;
}

export interface Delivery extends Push {
  repository: string;
  report: { at: string; line: string }[];
}

/** The design's pushes (45), minutes before `now`. */
const PUSHES: Omit<Push, "deliveryId" | "displayId" | "sha" | "at">[] = [
  { message: "Update API responses", branch: "main", author: "Maya Rao", status: "delivered" },
  { message: "Update the docs", branch: "docs/update", author: "Arnav B.", status: "skipped", reason: "Not the branch that deploys." },
  { message: "Fix upload retries", branch: "main", author: "Maya Rao", status: "failed", reason: "The delivery timed out." },
];
const MINUTES = [2, 8, 15];

function examplePushes(projectId: string, now: string): Push[] {
  return PUSHES.map((p, i) => ({
    ...p,
    deliveryId: `delivery-${projectId}-${i}`,
    displayId: `GH-${483 - i}`,
    sha: exampleSha(projectId, i),
    at: minutesAgo(now, MINUTES[i]!),
  }));
}

const autoDeploy = readStub(
  {
    id: "sources.autoDeploy",
    kind: "read",
    summary:
      "Automatic deploy settings for a project (or one service): on/off, repository, branch that deploys, target environment. Needs push webhooks (accept `push` in the GitHub webhook) and a stored setting; deploys still go through plan → deploy.apply with approval honoured. Aliases: sources.autoDeploy.get (45), the read side of sources.setAutoDeploy (17).",
    screens: ["17", "45"],
    replaceWith: "GET /api/platform/v1/github/project-source (repository + ref); webhook src/lib/sources/github/webhook.ts",
    label: "Automatic deploys aren't available yet",
  },
  (_projectId: string, hints: { serviceId?: string; repository?: string; branch?: string } = {}): AutoDeploySettings => ({
    enabled: false,
    repository: hints.repository ?? "team/atlas-api",
    branch: hints.branch ?? "main",
    ...(hints.serviceId ? { serviceId: hints.serviceId } : {}),
  })
);

const setAutoDeploy = writeStub<
  [projectId: string, input: { enabled: boolean; branch?: string; environmentId?: string; serviceId?: string }]
>({
  id: "sources.setAutoDeploy",
  kind: "write",
  summary: "Turn automatic deploys on or off for a project or service, choosing the branch and target environment.",
  screens: ["17", "45"],
  replaceWith: "none",
  label: "Automatic deploys aren't available yet — deploy from Review changes",
});

const pushes = readStub(
  {
    id: "sources.pushes",
    kind: "read",
    summary:
      "Recent pushes to the project's repository as GitHub delivered them, newest first, filterable by delivered / skipped / failed and cursor-paged: delivery id and short display id, commit title, sha, branch, author, time, status, reason and the deployment it started.",
    screens: ["45"],
    replaceWith: "none — the webhook accepts installation and ping events only",
    label: "Example pushes — Zenith doesn't receive GitHub pushes yet",
  },
  (
    projectId: string,
    query: { status?: "all" | PushStatus; limit?: number; cursor?: string } = {},
    hints: { now?: string } = {}
  ): PushPage => {
    const all = examplePushes(projectId, hints.now ?? EXAMPLE_NOW);
    const filtered = !query.status || query.status === "all" ? all : all.filter((p) => p.status === query.status);
    return { pushes: filtered.slice(0, query.limit ?? 50) };
  }
);

const delivery = readStub(
  {
    id: "sources.delivery",
    kind: "read",
    summary: "One GitHub delivery with its repository and the delivery report (timestamped lines: received, matched branch, started deployment or why not).",
    screens: ["45"],
    replaceWith: "none",
    label: "Example delivery — Zenith doesn't receive GitHub pushes yet",
  },
  (projectId: string, deliveryId: string, hints: { now?: string } = {}): Delivery => {
    const all = examplePushes(projectId, hints.now ?? EXAMPLE_NOW);
    const push = all.find((p) => p.deliveryId === deliveryId) ?? { ...all[2]!, deliveryId };
    const r = seeded("sources.delivery", deliveryId);
    return {
      ...push,
      repository: "team/atlas-api",
      report: [
        { at: push.at, line: `Received push ${push.sha} on ${push.branch}` },
        { at: push.at, line: push.status === "failed" ? `Delivery timed out after ${r.int(9, 11)} s` : "Matched the branch that deploys" },
      ],
    };
  }
);

const retryDelivery = writeStub<[projectId: string, deliveryId: string]>({
  id: "sources.retryDelivery",
  kind: "write",
  summary: "Ask GitHub to redeliver one webhook delivery ({ status, deploymentId? }); never deploys an older commit than the branch head.",
  screens: ["45"],
  replaceWith: "none",
  label: "Retrying deliveries isn't available yet",
});

export const sources = { autoDeploy, setAutoDeploy, pushes, delivery, retryDelivery } as const;

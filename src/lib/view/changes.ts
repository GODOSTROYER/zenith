/**
 * A changeset as the design lists it (Review changes, 14; Release draft, 48):
 * one row per thing a person did, not one per manifest record.
 *
 * Reads `Changeset.items[]` (`op`, `nodeType`, `nodeId`, `nodeName`,
 * `fields`, `explanation`, `costDeltaUsd`, `risk`) and, to find a binding's
 * endpoints, the working manifest (creates/updates) and the deployed manifest
 * (deletes). A binding whose endpoint is created (or deleted) in the same
 * changeset folds into that endpoint's row — "Add storage / Connect with api"
 * — instead of standing alone. A route created or deleted with its service
 * folds the same way.
 */
import type { ChangeItem, ChangeOp, Changeset } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import { serviceKindOf } from "./service-kind";

export interface ChangeGroup {
  /** the lead item's node id — stable React key */
  key: string;
  op: ChangeOp;
  nodeType: ChangeItem["nodeType"];
  nodeId: string;
  /** "Add storage", "Update api", "Remove cache", "Connect web to api" */
  title: string;
  /** "Connect with api", "Object storage", "replicas, size", or the explanation */
  subtitle: string;
  /** the lead item first, then everything folded into it */
  items: ChangeItem[];
  costDeltaUsd: number;
  risk: ChangeItem["risk"];
}

const RISK_RANK = { low: 0, medium: 1, high: 2 } as const;
const VERB: Record<ChangeOp, string> = { create: "Add", update: "Update", delete: "Remove" };

function endpointsOf(item: ChangeItem, manifests: { working?: ManifestGraph; deployed?: ManifestGraph }) {
  const m = item.op === "delete" ? (manifests.deployed ?? manifests.working) : (manifests.working ?? manifests.deployed);
  const b = m?.bindings.find((x) => x.id === item.nodeId);
  return b ? { from: b.from, to: b.to, manifest: m! } : null;
}

const nameIn = (m: ManifestGraph | undefined, id: string, fallback: string) =>
  m?.services.find((s) => s.id === id)?.name ??
  m?.resources.find((r) => r.id === id)?.name ??
  m?.routes.find((r) => r.id === id)?.host ??
  fallback;

export function groupChangeItems(
  changeset: Pick<Changeset, "items"> | readonly ChangeItem[],
  manifests: { working?: ManifestGraph; deployed?: ManifestGraph } = {}
): ChangeGroup[] {
  const items: readonly ChangeItem[] = "items" in changeset ? changeset.items : changeset;
  const groups = new Map<string, ChangeGroup>();
  const lead = (item: ChangeItem): ChangeGroup => ({
    key: item.nodeId,
    op: item.op,
    nodeType: item.nodeType,
    nodeId: item.nodeId,
    title: "",
    subtitle: "",
    items: [item],
    costDeltaUsd: item.costDeltaUsd,
    risk: item.risk,
  });

  // Pass 1: every service, resource and manifest item leads its own row.
  for (const item of items)
    if (item.nodeType === "service" || item.nodeType === "resource" || item.nodeType === "manifest")
      groups.set(item.nodeId, lead(item));

  const foldInto = (target: ChangeGroup, item: ChangeItem) => {
    target.items.push(item);
    target.costDeltaUsd += item.costDeltaUsd;
    if (RISK_RANK[item.risk] > RISK_RANK[target.risk]) target.risk = item.risk;
  };
  /** an endpoint row created/deleted alongside this item (same op), `to` preferred */
  const sameOpGroup = (ids: string[], op: ChangeOp) =>
    ids.map((id) => groups.get(id)).find((g) => g && g.op === op && op !== "update");

  // Pass 2: routes and bindings fold into an endpoint's row, or lead their own.
  const connections = new Map<string, string[]>(); // group key → names of folded binding peers
  for (const item of items) {
    if (item.nodeType === "route") {
      const m = item.op === "delete" ? (manifests.deployed ?? manifests.working) : (manifests.working ?? manifests.deployed);
      const serviceIds = m?.bindings.filter((b) => b.from === item.nodeId).map((b) => b.to) ?? [];
      const target = sameOpGroup(serviceIds, item.op);
      if (target) foldInto(target, item);
      else groups.set(item.nodeId, lead(item));
      continue;
    }
    if (item.nodeType !== "binding") continue;
    const ends = endpointsOf(item, manifests);
    const target = ends ? sameOpGroup([ends.to, ends.from], item.op) : undefined;
    if (target && ends) {
      foldInto(target, item);
      const peer = target.nodeId === ends.to ? ends.from : ends.to;
      const list = connections.get(target.key) ?? [];
      list.push(nameIn(ends.manifest, peer, peer));
      connections.set(target.key, list);
    } else groups.set(item.nodeId, lead(item));
  }

  // Titles, in the order the changeset listed the lead items.
  const ordered = items.map((i) => groups.get(i.nodeId)).filter((g, i, all): g is ChangeGroup => !!g && all.indexOf(g) === i);
  for (const g of ordered) {
    const head = g.items[0];
    const peers = connections.get(g.key);
    if (g.nodeType === "binding") {
      const ends = endpointsOf(head, manifests);
      const [from, to] = ends
        ? [nameIn(ends.manifest, ends.from, ends.from), nameIn(ends.manifest, ends.to, ends.to)]
        : head.nodeName.split(" → ");
      g.title =
        g.op === "create" ? `Connect ${from} to ${to ?? ""}`.trim()
          : g.op === "delete" ? `Disconnect ${from} from ${to ?? ""}`.trim()
            : `Update connection ${head.nodeName}`;
      g.subtitle = head.explanation;
    } else if (g.nodeType === "route") {
      g.title = `${VERB[g.op]} domain ${head.nodeName}`;
      g.subtitle = head.explanation;
    } else if (g.nodeType === "manifest") {
      g.title = head.nodeName;
      g.subtitle = head.explanation;
    } else {
      g.title = `${VERB[g.op]} ${head.nodeName}`;
      const verb = g.op === "delete" ? "Disconnect from" : "Connect with";
      const fields = head.fields?.map((f) => f.field).join(", ");
      const m = g.op === "delete" ? (manifests.deployed ?? manifests.working) : (manifests.working ?? manifests.deployed);
      g.subtitle = peers?.length
        ? `${verb} ${peers.join(", ")}`
        : g.op === "update" && fields
          ? fields
          : m && (m.services.some((s) => s.id === g.nodeId) || m.resources.some((r) => r.id === g.nodeId))
            ? serviceKindOf(m, g.nodeId).label
            : head.explanation;
    }
    g.costDeltaUsd = Math.round(g.costDeltaUsd * 100) / 100;
  }
  return ordered;
}

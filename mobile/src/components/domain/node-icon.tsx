import type { LucideIcon } from "lucide-react-native";
import { Archive, Clock, Cog, Database, FileText, Globe, ListOrdered, Mail, Signpost, Zap } from "lucide-react-native";

import { IconTile, type StatusTone } from "@/components/ui";
import type { ResourceKind, ServiceKind } from "@/lib/types";

export type NodeKind = ServiceKind | ResourceKind | "route";

/** One distinct glyph per kind of node in the system graph. */
const GLYPH: Record<NodeKind, LucideIcon> = {
  web: Globe,
  worker: Cog,
  cron: Clock,
  static: FileText,
  postgres: Database,
  redis: Zap,
  object_store: Archive,
  queue: ListOrdered,
  email: Mail,
  route: Signpost,
};

const LABEL: Record<NodeKind, string> = {
  web: "Web service",
  worker: "Worker",
  cron: "Cron job",
  static: "Static site",
  postgres: "Postgres",
  redis: "Redis",
  object_store: "Object store",
  queue: "Queue",
  email: "Email",
  route: "Route",
};

/** "Web service", "Postgres", "Route" — how a node kind is named in prose. */
export const nodeKindLabel = (kind: NodeKind): string => LABEL[kind] ?? kind;

/** Round glyph for a node of the system graph. `tone` tints it — pass the node's health tone. */
export function NodeIcon({ kind, size = 36, tone = "neutral" }: { kind: NodeKind; size?: number; tone?: StatusTone }) {
  return <IconTile icon={GLYPH[kind] ?? Cog} tone={tone} size={size} />;
}

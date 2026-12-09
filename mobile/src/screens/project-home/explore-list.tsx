import { useRouter } from "expo-router";
import { Activity, Boxes, CodeXml, GitCompareArrows, Rocket, ScrollText, Settings, ShieldCheck } from "lucide-react-native";

import { Chip, Icon, Row, RowGroup, Section, type StatusTone } from "@/components/ui";
import { plural, rev, timeAgo } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { Deployment, Project, Revision, SecurityFinding } from "@/lib/types";

import type { Loadable } from "./environment-status";

export interface ExploreListProps {
  project: Project;
  revisions: Revision[];
  /** the selected environment; rows that need one are left out without it */
  environmentId?: string;
  /** the selected environment's latest deployment */
  latest?: Deployment;
  findings: Loadable<SecurityFinding[]>;
}

/** Every other place a project goes, with the one fact worth knowing before opening it. */
export function ExploreList({ project, revisions, environmentId, latest, findings }: ExploreListProps) {
  const router = useRouter();
  const projectId = project.id;

  const manifest = project.workingManifest;
  const nodes = manifest.services.length + manifest.resources.length + manifest.routes.length;
  const latestRevision = revisions.reduce<number | undefined>((highest, revision) => (highest === undefined || revision.number > highest ? revision.number : highest), undefined);

  const open = (findings.data ?? []).filter((finding) => finding.status === "open");
  const worst: StatusTone = open.some((finding) => finding.severity === "high") ? "err" : open.some((finding) => finding.severity === "medium") ? "warn" : "neutral";
  const securityValue = findings.data ? (open.length === 0 ? "None open" : undefined) : findings.failed ? "Unavailable" : undefined;

  return (
    <Section title="Explore">
      <RowGroup>
        <Row title="System map" leading={<Icon icon={Boxes} tone="mute" />} value={plural(nodes, "node")} onPress={() => router.push(routes.system(projectId, environmentId))} />
        <Row
          title="Deploys"
          leading={<Icon icon={Rocket} tone="mute" />}
          value={environmentId ? (latest ? timeAgo(latest.endedAt ?? latest.startedAt ?? latest.createdAt) : "None yet") : undefined}
          onPress={() => router.push(routes.deploys(projectId, environmentId))}
        />
        <Row
          title="Revisions"
          leading={<Icon icon={GitCompareArrows} tone="mute" />}
          value={latestRevision === undefined ? "None yet" : rev(latestRevision)}
          mono={latestRevision !== undefined}
          onPress={() => router.push(routes.revisions(projectId))}
        />
        {environmentId ? <Row title="Logs" leading={<Icon icon={ScrollText} tone="mute" />} onPress={() => router.push(routes.logs(projectId, environmentId))} /> : null}
        <Row
          title="Security"
          leading={<Icon icon={ShieldCheck} tone="mute" />}
          value={securityValue}
          trailing={open.length > 0 ? <Chip label={`${open.length} open`} tone={worst} /> : undefined}
          onPress={() => router.push(routes.security(projectId))}
        />
        <Row title="Source" leading={<Icon icon={CodeXml} tone="mute" />} onPress={() => router.push(routes.source(projectId))} />
        <Row title="Activity" leading={<Icon icon={Activity} tone="mute" />} onPress={() => router.push(routes.projectActivity(projectId))} />
        <Row title="Settings" leading={<Icon icon={Settings} tone="mute" />} onPress={() => router.push(routes.projectSettings(projectId))} />
      </RowGroup>
    </Section>
  );
}

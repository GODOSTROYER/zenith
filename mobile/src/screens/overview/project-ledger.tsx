import { useRouter } from "expo-router";
import { View } from "react-native";

import { deployTone, HealthDot, RevisionTag, TimeAgo } from "@/components/domain";
import { Section, Skeleton, StatusDot, Text } from "@/components/ui";
import { plural, timeAgo } from "@/lib/format";
import { useHealth, useRevision } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { environmentsOf, latestDeployment } from "@/lib/selection";
import type { Bootstrap, Deployment, Environment, Project } from "@/lib/types";
import { useTheme } from "@/theme";

import { deploymentTime, PROJECT_ROWS, rankProjects, standingOf } from "./glance";
import { Ledger } from "./ledger";
import { LedgerRow } from "./ledger-row";
import { RowAside } from "./row-aside";

/** Production revisions shown per project; a project rarely has more than one production environment. */
const REVISION_TAGS = 2;

interface ProjectLedgerProps {
  boot: Bootstrap;
  /** environments whose health is already being read for the status band */
  probedIds: string[];
}

/** One ruled row per project: its environments at a glance, what production runs, when it last deployed. */
export function ProjectLedger({ boot, probedIds }: ProjectLedgerProps) {
  const t = useTheme();
  const router = useRouter();
  const ranked = rankProjects(boot);
  const shown = ranked.slice(0, PROJECT_ROWS);

  return (
    <Section
      title="Projects"
      action={{ label: "All", onPress: () => router.push(routes.projects()) }}
      footnote={ranked.length > shown.length ? `${shown.length} of ${plural(ranked.length, "project")}, the ones that need a look first.` : undefined}
      style={{ paddingHorizontal: t.space.gutter }}>
      <Ledger>
        {shown.map((project) => (
          <ProjectRow key={project.id} project={project} boot={boot} probedIds={probedIds} onPress={() => router.push(routes.project(project.id))} />
        ))}
      </Ledger>
    </Section>
  );
}

function ProjectRow({ project, boot, probedIds, onPress }: { project: Project; boot: Bootstrap; probedIds: string[]; onPress: () => void }) {
  const t = useTheme();
  const environments = environmentsOf(boot, project.id).map((environment) => ({ environment, deployment: latestDeployment(boot, environment.id) }));
  const last = environments.reduce<string | undefined>((latest, { deployment }) => (deployment && (!latest || deploymentTime(deployment) > latest) ? deploymentTime(deployment) : latest), undefined);
  const production = environments.filter(({ environment }) => environment.class === "production" && !!environment.deployedRevisionId).slice(0, REVISION_TAGS);

  const spoken = environments.map(({ environment, deployment }) => `${environment.name} ${standingOf(environment, deployment).word}`).join(", ");

  return (
    <LedgerRow onPress={onPress} label={`${project.name}. ${spoken || "No environments yet"}. ${last ? `Last deploy ${timeAgo(last)}` : "Never deployed"}.`} hint="Opens the project">
      <View style={{ flex: 1, gap: t.space.sm }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {project.name}
        </Text>
        {environments.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: t.space.lg, rowGap: t.space.xs }}>
            {environments.map(({ environment, deployment }) => (
              <EnvironmentMark key={environment.id} environment={environment} deployment={deployment} probed={probedIds.includes(environment.id)} />
            ))}
          </View>
        ) : (
          <Text variant="meta" tone="faint">
            No environments yet
          </Text>
        )}
      </View>
      <RowAside spread>
        <View style={{ flexDirection: "row", gap: t.space.xs }}>
          {production.map(({ environment }) => (
            <ProductionRevision key={environment.id} revisionId={environment.deployedRevisionId} />
          ))}
        </View>
        {last ? (
          <TimeAgo iso={last} />
        ) : (
          <Text variant="meta" tone="faint">
            Not deployed
          </Text>
        )}
      </RowAside>
    </LedgerRow>
  );
}

/**
 * One environment in the strip: a status dot and its name. A deploy that is
 * moving, failed or waiting speaks first; otherwise the dot is the
 * environment's health. Production wears the amber ring and name.
 */
function EnvironmentMark({ environment, deployment, probed }: { environment: Environment; deployment: Deployment | undefined; probed: boolean }) {
  const t = useTheme();
  const health = useHealth(probed ? environment.id : undefined);
  const production = environment.class === "production";
  const { standing } = standingOf(environment, deployment);

  const dot =
    deployment && standing !== "live" && standing !== "idle" ? (
      <StatusDot tone={deployTone(deployment.status)} pulse={standing === "moving"} />
    ) : standing === "idle" ? (
      <HealthDot state="not_deployed" />
    ) : probed ? (
      <HealthDot state={health.data?.state ?? "unknown"} />
    ) : (
      // Beyond the probe limit: live by its last deploy, health not read here.
      <StatusDot tone={deployTone("succeeded")} />
    );

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.xs }}>
      <View
        style={{
          // Only production draws the ring; other dots keep its height and sit flush with the project name.
          width: production ? t.space.lg : t.space.sm,
          height: t.space.lg,
          borderRadius: t.radius.pill,
          borderWidth: 1,
          borderColor: production ? t.c.prod : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}>
        {dot}
      </View>
      <Text variant="meta" tone={production ? "prod" : "mute"} numberOfLines={1}>
        {environment.name}
      </Text>
    </View>
  );
}

/** The revision a production environment runs, written `r12`. Revisions are immutable, so this is read once. */
function ProductionRevision({ revisionId }: { revisionId: string | undefined }) {
  const t = useTheme();
  const revision = useRevision(revisionId);
  if (revision.data) return <RevisionTag number={revision.data.revision.number} />;
  // Hold the tag's place while it loads; show nothing rather than a guess if it cannot be read.
  return revision.isPending && revisionId ? <Skeleton width={t.space.xxl} height={t.space.xl - t.space.hair} /> : null;
}

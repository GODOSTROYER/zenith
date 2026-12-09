import { useRouter } from "expo-router";
import { View } from "react-native";

import { ActorDot, TimeAgo } from "@/components/domain";
import { ErrorNote, Section, Skeleton, Text } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { AuditEvent, Project } from "@/lib/types";
import { useTheme } from "@/theme";

import { ACTIVITY_ROWS } from "./glance";
import { Ledger } from "./ledger";
import { LedgerRow } from "./ledger-row";

interface RecentActivityProps {
  /** undefined until the first answer */
  events: AuditEvent[] | undefined;
  error: Error | null;
  onRetry: () => void;
  projects: Project[];
}

/** The last few audit events of the workspace. The Activity tab has the full trail. */
export function RecentActivity({ events, error, onRetry, projects }: RecentActivityProps) {
  const t = useTheme();
  const router = useRouter();

  return (
    <Section title="Recent activity" action={{ label: "All", onPress: () => router.push(routes.activity()) }} style={{ paddingHorizontal: t.space.gutter }}>
      {events ? (
        <Ledger>
          {events.slice(0, ACTIVITY_ROWS).map((event) => (
            <ActivityRow key={event.id} event={event} project={projects.find((project) => project.id === event.projectId)} />
          ))}
        </Ledger>
      ) : error ? (
        <ErrorNote title="Activity did not load" error={error} onRetry={onRetry} />
      ) : (
        <ActivitySkeleton />
      )}
    </Section>
  );
}

function ActivityRow({ event, project }: { event: AuditEvent; project: Project | undefined }) {
  const t = useTheme();
  const outcome = event.result === "error" ? "failed" : event.result === "denied" ? "denied" : undefined;
  const where = project?.name ?? "workspace";
  // The dot and the time sit on the summary's first line, whatever its length.
  const firstLine = { height: t.type.secondary.lineHeight, justifyContent: "center", alignSelf: "flex-start" } as const;

  return (
    <LedgerRow label={`${event.actor.name}: ${event.summary}. ${where}${outcome ? `, ${outcome}` : ""}, ${timeAgo(event.ts)}.`}>
      <View style={firstLine}>
        <ActorDot actor={event.actor} showName={false} />
      </View>
      <View style={{ flex: 1, gap: t.space.hair }}>
        <Text variant="secondary" numberOfLines={2}>
          {event.summary}
        </Text>
        <Text variant="meta" tone="faint" numberOfLines={1}>
          {`${event.actor.name} · ${where}`}
          {outcome ? (
            <>
              {" · "}
              <Text variant="meta" tone={event.result === "error" ? "err" : "warn"}>
                {outcome}
              </Text>
            </>
          ) : null}
        </Text>
      </View>
      <View style={firstLine}>
        <TimeAgo iso={event.ts} />
      </View>
    </LedgerRow>
  );
}

/** Rows in the shape of the ledger, while the first page of the trail loads. */
function ActivitySkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Loading recent activity" style={{ gap: t.space.lg, paddingVertical: t.space.md }}>
      {(["72%", "58%", "66%", "49%"] as const).map((width) => (
        <View key={width} style={{ gap: t.space.sm }}>
          <Skeleton width={width} height={t.space.md} />
          <Skeleton width="34%" height={t.space.sm} />
        </View>
      ))}
    </View>
  );
}

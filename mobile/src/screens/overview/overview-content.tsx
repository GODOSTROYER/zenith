import { useEffect, useState } from "react";
import { View } from "react-native";

import { DemoBanner } from "@/components/domain";
import { ErrorNote } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import type { Approval, AuditEvent, Bootstrap } from "@/lib/types";
import { duration, STAGGER, useTheme } from "@/theme";

import { Enter } from "./enter";
import { EnvironmentReadings } from "./environment-readings";
import { factsOf, inMotion, needsOf, probeTargets, situationOf, statusSentence, type Reading } from "./glance";
import { InMotion } from "./in-motion";
import { NeedsYou } from "./needs-you";
import { ProjectLedger } from "./project-ledger";
import { RecentActivity } from "./recent-activity";
import { StatusBand } from "./status-band";

/** Stagger slots, top to bottom. A slot whose section is absent is simply skipped. */
const SLOT = { band: 0, needs: 1, motion: 2, projects: 3, activity: 4 } as const;
/** How long the first content render counts as "arriving". Sections that mount after it do not animate. */
const ARRIVAL = duration.base + STAGGER * (SLOT.activity + 2);

export interface OverviewContentProps {
  boot: Bootstrap;
  /** the last bootstrap refresh failed; `boot` is the last known state, read at `readAt` */
  staleError: Error | null;
  readAt: number;
  onRetry: () => void;
  approvals: Approval[];
  approvalsError: Error | null;
  onRetryApprovals: () => void;
  /** undefined until the audit trail first answers */
  activity: AuditEvent[] | undefined;
  activityError: Error | null;
  onRetryActivity: () => void;
  demo: boolean;
}

/**
 * The Overview with data. Top to bottom, in the order the reader needs it: the
 * status sentence (the focal point), what needs them, what is moving, the
 * project ledger, the recent trail. Sections sit on the ground and return
 * nothing when they have nothing to say.
 */
export function OverviewContent(props: OverviewContentProps) {
  const { boot, activity, activityError, onRetryActivity } = props;
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setArriving(false), ARRIVAL);
    return () => clearTimeout(timer);
  }, []);

  const probedIds = probeTargets(boot).map((environment) => environment.id);
  const moving = inMotion(boot);
  // Shown while it loads or fails; hidden only once it is known to be empty.
  const showActivity = activity === undefined || activity.length > 0;

  return (
    <>
      <EnvironmentReadings environmentIds={probedIds}>{(readings) => <Standing {...props} readings={readings} arriving={arriving} />}</EnvironmentReadings>
      {moving.length > 0 ? (
        <Enter index={SLOT.motion} arriving={arriving}>
          <InMotion moving={moving} />
        </Enter>
      ) : null}
      <Enter index={SLOT.projects} arriving={arriving}>
        <ProjectLedger boot={boot} probedIds={probedIds} />
      </Enter>
      {showActivity ? (
        <Enter index={SLOT.activity} arriving={arriving}>
          <RecentActivity events={activity} error={activityError} onRetry={onRetryActivity} projects={boot.projects} />
        </Enter>
      ) : null}
    </>
  );
}

/** The two sections that depend on health readings: the status band and "Needs you". */
function Standing({ boot, staleError, readAt, onRetry, approvals, approvalsError, onRetryApprovals, demo, readings, arriving }: OverviewContentProps & { readings: Reading[]; arriving: boolean }) {
  const t = useTheme();
  const situation = situationOf(boot, approvals, readings);
  const needs = needsOf(situation);
  const facts = factsOf(boot, readings, demo);

  return (
    <>
      <Enter index={SLOT.band} arriving={arriving}>
        <View style={{ gap: t.space.lg }}>
          {/* A sentence built on stale data says how old its data is. */}
          <StatusBand sentence={statusSentence(situation, boot.role)} facts={staleError ? [`last read ${timeAgo(new Date(readAt).toISOString())}`, ...facts] : facts} />
          {demo || staleError ? (
            <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.md }}>
              {demo ? <DemoBanner /> : null}
              {staleError ? <ErrorNote title="Could not refresh" error={staleError} onRetry={onRetry} /> : null}
            </View>
          ) : null}
        </View>
      </Enter>
      {needs.length > 0 || approvalsError ? (
        <Enter index={SLOT.needs} arriving={arriving}>
          <NeedsYou needs={needs} approvalsError={approvalsError} onRetryApprovals={onRetryApprovals} />
        </Enter>
      ) : null}
    </>
  );
}

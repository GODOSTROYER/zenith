import { View } from "react-native";

import { LogView } from "@/components/domain";
import { FilterChips, Section, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import type { DeploymentStream } from "@/lib/queries";
import type { DeploymentStep } from "@/lib/types";
import { useTheme } from "@/theme";

import { LOG_ALL, LOG_LIVE, runningStep } from "./deployment-copy";

/** Tall enough to read a step's tail without the log taking over the page. */
const LOG_HEIGHT = 280;

export interface DeploymentLogsProps {
  logs: DeploymentStream["logs"];
  steps: DeploymentStep[];
  /** steps are still running: offer "Live", which follows the step doing work */
  moving: boolean;
  /** the event stream is still open (it replays a finished deployment's lines too) */
  streaming: boolean;
  /** `LOG_LIVE`, `LOG_ALL` or a step id — already resolved by `resolveLogFilter` */
  filter: string;
  onFilter: (next: string) => void;
}

/**
 * One log view for the whole deployment. While it runs, "Live" follows the
 * current step; "All" and the per-step chips read the durable record. Tapping
 * a step in the timeline picks the same filter.
 */
export function DeploymentLogs({ logs, steps, moving, streaming, filter, onFilter }: DeploymentLogsProps) {
  const t = useTheme();

  // "Live" shows the step that is running; between steps, the one that spoke last.
  const current = runningStep(steps) ?? steps.find((step) => step.id === logs[logs.length - 1]?.stepId);
  const stepId = filter === LOG_LIVE ? current?.id : filter === LOG_ALL ? undefined : filter;
  const shown = stepId ? logs.filter((line) => line.stepId === stepId) : logs;
  // Provider output is quieter than Zenith's own lines.
  const lines = shown.map((line) => ({ ts: line.ts, message: line.line, level: line.stream === "provider" ? ("debug" as const) : ("info" as const) }));

  // A chip for every step that has spoken, and for the picked step even if it has not.
  const chipSteps = steps.filter((step) => step.id === filter || logs.some((line) => line.stepId === step.id));
  const options = [...(moving ? [{ value: LOG_LIVE, label: "Live" }] : []), { value: LOG_ALL, label: "All", count: logs.length }, ...chipSteps.map((step) => ({ value: step.id, label: step.title }))];

  const caption =
    filter === LOG_LIVE
      ? current
        ? `Following “${current.title}”. ${plural(lines.length, "line")} so far.`
        : "Following the deployment. Lines appear as steps start."
      : `${plural(lines.length, "line")}${stepId ? " from this step" : " across every step"}.`;

  return (
    <Section title="Logs">
      <View style={{ gap: t.space.md }}>
        <FilterChips options={options} value={filter} onChange={onFilter} bleed />
        <LogView
          lines={lines}
          follow={moving}
          height={LOG_HEIGHT}
          emptyLabel={moving ? "Waiting for the first log line." : streaming ? "Reading the log." : stepId ? "This step wrote no log lines." : "No log lines were recorded."}
        />
        <Text variant="meta" tone="faint" tabular>
          {caption}
        </Text>
      </View>
    </Section>
  );
}

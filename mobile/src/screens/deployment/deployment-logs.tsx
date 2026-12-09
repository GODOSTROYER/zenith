import { useState } from "react";
import { View } from "react-native";

import { LogView } from "@/components/domain";
import { FilterChips, Section, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import type { DeploymentStream } from "@/lib/queries";
import type { DeploymentStep } from "@/lib/types";
import { useTheme } from "@/theme";

import { runningStep } from "./deployment-copy";

const LIVE = "live";
const ALL = "all";
/** Tall enough to read a step's tail without the log taking over the page. */
const LOG_HEIGHT = 280;

export interface DeploymentLogsProps {
  logs: DeploymentStream["logs"];
  steps: DeploymentStep[];
  /** steps are still running: offer "Live", which follows the step doing work */
  moving: boolean;
  /** the event stream is still open (it replays a finished deployment's lines too) */
  streaming: boolean;
}

/**
 * One log view for the whole deployment. While it runs, "Live" follows the
 * current step; "All" and the per-step chips read the durable record.
 */
export function DeploymentLogs({ logs, steps, moving, streaming }: DeploymentLogsProps) {
  const t = useTheme();
  // null = the default for the deployment's state: Live while moving, All afterwards.
  const [choice, setChoice] = useState<string | null>(null);

  const withLines = steps.filter((step) => logs.some((line) => line.stepId === step.id));
  const fallback = moving ? LIVE : ALL;
  const valid = choice !== null && (choice === ALL || (choice === LIVE && moving) || withLines.some((step) => step.id === choice));
  const filter = valid ? choice : fallback;

  // "Live" shows the step that is running; between steps, the one that spoke last.
  const current = runningStep(steps) ?? steps.find((step) => step.id === logs[logs.length - 1]?.stepId);
  const stepId = filter === LIVE ? current?.id : filter === ALL ? undefined : filter;
  const shown = stepId ? logs.filter((line) => line.stepId === stepId) : logs;
  const lines = shown.map((line) => ({ ts: line.ts, message: line.line, level: line.stream === "provider" ? ("debug" as const) : ("info" as const) }));

  const options = [
    ...(moving ? [{ value: LIVE, label: "Live" }] : []),
    { value: ALL, label: "All", count: logs.length },
    ...withLines.map((step) => ({ value: step.id, label: step.title })),
  ];

  return (
    <Section title="Logs">
      <View style={{ gap: t.space.md }}>
        <FilterChips
          options={options}
          value={filter}
          onChange={setChoice}
        />
        <LogView lines={lines} follow={moving} height={LOG_HEIGHT} emptyLabel={moving ? "Waiting for the first log line." : streaming ? "Reading the log." : "No log lines were recorded."} />
        <Text variant="meta" tone="faint" tabular>
          {filter === LIVE ? (current ? `Following “${current.title}”. ${plural(lines.length, "line")} so far.` : "Following the deployment. Lines appear as steps start.") : `${plural(lines.length, "line")}${stepId ? " from this step" : " across every step"}.`}
        </Text>
      </View>
    </Section>
  );
}

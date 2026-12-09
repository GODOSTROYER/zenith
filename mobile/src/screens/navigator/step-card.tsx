import { useRouter } from "expo-router";
import { HelpCircle } from "lucide-react-native";
import { View } from "react-native";

import { CodeBlock, RiskBadge, SimulatedChip } from "@/components/domain";
import { Button, Callout, Chip, StatusDot, Text } from "@/components/ui";
import { titleCase } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { NavigatorRun, NavigatorStep } from "@/lib/types";
import { useTheme } from "@/theme";

import { Disclosure } from "./disclosure";
import { LinkRow } from "./link-row";
import { isExecutable, isSimulatedStep, stepStatus } from "./run-model";

export interface StepApproval {
  onApprove: () => void;
  /** this step's approval is in flight */
  busy: boolean;
  /** why this person cannot approve it right now */
  blockedReason?: string;
}

export interface StepCardProps {
  run: NavigatorRun;
  step: NavigatorStep;
  /** last in the sequence: the rail stops at its node */
  last: boolean;
  /** also show the result and the recorded input */
  detailed?: boolean;
  /** present only while this step can be approved */
  approval?: StepApproval;
}

/** Compact, readable JSON for a step's recorded input. */
function formatInput(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

const NOTE_LABEL: Record<string, string> = { _clarify: "Not understood", _blocked: "Blocked" };

/**
 * One step of a plan on the sequence rail: what it is, why, which registered
 * action it calls, its risk, and where it stands.
 */
export function StepCard({ run, step, last, detailed, approval }: StepCardProps) {
  const t = useTheme();
  const router = useRouter();
  const status = stepStatus(run, step);
  const executable = isExecutable(step);
  const simulated = isSimulatedStep(run, step);
  const input = detailed ? formatInput(step.input) : undefined;

  // The node carries the status; a finished step is neutral, never success-green.
  const node =
    step.status === "running"
      ? { border: t.c.nav, fill: t.c.navDim, ink: t.c.nav }
      : step.status === "failed"
        ? { border: t.c.err, fill: t.c.errDim, ink: t.c.err }
        : step.status === "done"
          ? { border: t.c.ruleStrong, fill: t.c.overlay, ink: t.c.ink }
          : step.status === "skipped"
            ? { border: t.c.rule, fill: "transparent", ink: t.c.inkGhost }
            : { border: t.c.controlRule, fill: "transparent", ink: t.c.inkFaint };

  return (
    <View style={{ flexDirection: "row", gap: t.space.md }}>
      <View style={{ width: t.space.xl, alignItems: "center" }}>
        <View
          style={{
            width: t.space.xl,
            height: t.space.xl,
            borderRadius: t.radius.pill,
            borderWidth: 1,
            borderColor: node.border,
            backgroundColor: node.fill,
            alignItems: "center",
            justifyContent: "center",
          }}>
          <Text variant="monoSmall" tabular style={{ color: node.ink }}>
            {step.seq}
          </Text>
        </View>
        {last ? null : <View style={{ flex: 1, width: 1, marginTop: t.space.xs, backgroundColor: t.c.rule }} />}
      </View>

      <View style={{ flex: 1, gap: t.space.sm, paddingBottom: last ? 0 : t.space.xl }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.sm }}>
          <Text variant="bodyStrong" tone={step.status === "skipped" ? "mute" : "ink"} style={{ flex: 1 }}>
            {step.title}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.xs, paddingTop: t.space.hair }}>
            {step.status === "running" ? <StatusDot tone="info" pulse /> : null}
            <Text variant="meta" tone={status.tone} style={{ fontFamily: t.font.uiSemi }}>
              {status.label}
            </Text>
          </View>
        </View>

        <Text variant="secondary" tone="mute" numberOfLines={detailed ? undefined : 3}>
          {step.rationale}
        </Text>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>
          {executable ? <RiskBadge risk={step.risk} /> : <Chip label={NOTE_LABEL[step.actionId] ?? "Cannot run"} tone="warn" icon={HelpCircle} />}
          {simulated ? <SimulatedChip /> : null}
          {executable ? (
            <Text variant="monoSmall" tone="faint" selectable>
              {step.actionId}
            </Text>
          ) : null}
        </View>

        {step.status === "failed" ? (
          <Callout tone="err" body={step.error ?? step.resultSummary ?? "This step failed without a recorded reason."} />
        ) : step.error ? (
          <Text variant="secondary" tone="err" selectable>
            {step.error}
          </Text>
        ) : null}

        {detailed && step.resultSummary && step.status !== "failed" ? (
          <View style={{ gap: t.space.xs }}>
            <Text variant="label" tone="faint">
              {simulated ? "Recorded receipt" : "Result"}
            </Text>
            {simulated ? <Text variant="secondary">Sandbox deployment completed. Its outputs are simulated; no live endpoint was verified.</Text> : null}
            <Text variant="secondary" tone={simulated ? "mute" : "ink"} selectable>
              {step.resultSummary}
            </Text>
          </View>
        ) : null}

        {approval ? (
          <View style={{ gap: t.space.xs, paddingTop: t.space.xs }}>
            <Button title="Approve step" variant="nav" haptic="commit" full loading={approval.busy} disabled={Boolean(approval.blockedReason)} disabledReason={approval.blockedReason} onPress={approval.onApprove} testID={`navigator-approve-${step.id}`} />
            {approval.blockedReason ? null : (
              <Text variant="meta" tone="faint" align="center">
                {`${titleCase(step.risk)} risk. It runs with your permissions and is recorded in the audit trail.`}
              </Text>
            )}
          </View>
        ) : null}

        {step.deploymentId ? <LinkRow label="Open deployment" accessibilityLabel={`Open the deployment from step ${step.seq}`} onPress={() => router.push(routes.deployment(step.deploymentId!))} /> : null}

        {input ? (
          <Disclosure label="Recorded input">
            <CodeBlock code={input} language="json" maxHeight={240} />
          </Disclosure>
        ) : null}
      </View>
    </View>
  );
}

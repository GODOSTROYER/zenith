import { useRouter } from "expo-router";
import { ChevronRight, Hourglass } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { SimulatedChip } from "@/components/domain";
import { gimbalStateForRun } from "@/components/gimbal";
import { Callout, Divider, Icon, KeyValue, StatusDot, Surface, Text, type StatusTone } from "@/components/ui";
import { clock, dayLabel } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { NavigatorRun } from "@/lib/types";
import { isEnded } from "@/screens/navigator/run-model";
import { useTheme } from "@/theme";

/**
 * The evidence behind a run's outcome. "Verified" appears only when the typed
 * run state says so — passed, authoritative, non-simulated provider evidence.
 * A sandbox check is a simulation and is labelled as one, in neutral ink.
 */
export function VerificationReceipt({ run }: { run: NavigatorRun }) {
  const t = useTheme();
  const router = useRouter();
  const evidence = run.verification;

  const pending = run.verificationPending ? (
    <Callout tone="info" icon={Hourglass} title="Verification pending" body="Checking the completed deployment against the provider. Waiting for evidence before confirming the result." />
  ) : null;

  if (!evidence) {
    return (
      <View style={{ gap: t.space.md }}>
        {pending}
        {run.verificationNote ? (
          <Text variant="secondary" tone="mute" selectable>
            {run.verificationNote}
          </Text>
        ) : null}
        {!pending && !run.verificationNote ? (
          <Text variant="secondary" tone="mute">
            {run.status === "done"
              ? "No provider verification was recorded for this run. Inspect each step for its recorded outcome."
              : isEnded(run)
                ? "This run ended before anything was verified."
                : "Provider verification happens after the last applied step."}
          </Text>
        ) : null}
      </View>
    );
  }

  const passed = evidence.status === "passed";
  // Two locks on the success tone: the typed run state, and the evidence itself being real.
  const verified = passed && !evidence.simulated && gimbalStateForRun(run) === "verified";
  const headline = evidence.simulated ? (passed ? "Simulation complete" : "Simulation checks failed") : verified ? "Verified" : passed ? "Provider checks passed" : "Verification failed";
  const tone: StatusTone = !passed ? "err" : verified ? "ok" : "neutral";
  const checks = evidence.checks ?? [];

  return (
    <View style={{ gap: t.space.md }}>
      {pending}
      <Surface>
        <View style={{ gap: t.space.sm }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
            <StatusDot tone={tone} />
            <Text variant="heading" tone={tone === "neutral" ? "ink" : tone} style={{ flex: 1 }}>
              {headline}
            </Text>
            {evidence.simulated ? <SimulatedChip /> : null}
          </View>
          {evidence.simulated ? <Text variant="secondary">This run was verified against the sandbox simulation, not a real provider.</Text> : null}
          {run.verificationNote ? (
            <Text variant="secondary" tone="mute" selectable>
              {run.verificationNote}
            </Text>
          ) : null}
        </View>

        <Divider />

        <View>
          <KeyValue label="Checked" value={`${dayLabel(evidence.checkedAt)}, ${clock(evidence.checkedAt)}`} />
          <KeyValue label="Checked against" value={evidence.simulated ? "Sandbox simulation" : "Provider"} />
          <KeyValue label="Evidence" value={evidence.evidenceRef} mono />
        </View>

        {checks.length > 0 ? (
          <>
            <Divider />
            <View>
              <Text variant="label" tone="faint">
                {evidence.simulated ? "Simulated checks" : "Provider checks"}
              </Text>
              {checks.map((check, index) => {
                // A sandbox pass is recorded, not celebrated: only real provider evidence earns the success tone.
                const checkTone = !check.passed ? "err" : !evidence.simulated && check.provider !== "sandbox" ? "ok" : "mute";
                const outcome = check.passed ? "Passed" : "Failed";
                return (
                  <View key={`${check.deploymentId}-${index}`}>
                    {index > 0 ? <Divider /> : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${outcome}: ${check.detail}`}
                      accessibilityHint="Opens the deployment this check inspected"
                      onPress={() => router.push(routes.deployment(check.deploymentId))}
                      style={({ pressed }) => ({
                        minHeight: 52,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: t.space.md,
                        paddingVertical: t.space.md,
                        // the highlight runs edge to edge inside the surface
                        marginHorizontal: -t.space.lg,
                        paddingHorizontal: t.space.lg,
                        backgroundColor: pressed ? t.c.press : "transparent",
                      })}>
                      <View style={{ flex: 1, gap: t.space.xs }}>
                        <Text variant="secondary">
                          <Text variant="secondary" tone={checkTone} style={{ fontFamily: t.font.uiSemi }}>
                            {`${outcome}  `}
                          </Text>
                          {check.detail}
                        </Text>
                        <Text variant="monoSmall" tone="faint" tabular>
                          {`${check.provider} · ${check.revisionId}`}
                        </Text>
                      </View>
                      <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </>
        ) : null}
      </Surface>
    </View>
  );
}

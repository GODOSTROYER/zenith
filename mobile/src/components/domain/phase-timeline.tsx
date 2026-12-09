import { Check, Minus, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { Icon, StatusDot, Text, useStatusColors, type StatusTone, type Tone } from "@/components/ui";
import { duration } from "@/lib/format";
import type { DeploymentPhase, DeploymentStep, StepStatus } from "@/lib/types";
import { useTheme } from "@/theme";

const PHASES: { key: DeploymentPhase; label: string }[] = [
  { key: "prepare", label: "Prepare" },
  { key: "provision", label: "Provision" },
  { key: "release", label: "Release" },
  { key: "verify", label: "Verify" },
];

type PhaseState = "idle" | "running" | "done" | "failed" | "skipped";

/** Diameter of a phase node; the rail runs through its centre. */
const NODE = 20;
/** Box a step glyph sits in — one line of `secondary` text tall. */
const STEP_GLYPH = 18;

function phaseState(steps: DeploymentStep[]): PhaseState {
  if (steps.length === 0) return "idle";
  if (steps.some((s) => s.status === "failed")) return "failed";
  if (steps.some((s) => s.status === "running")) return "running";
  if (steps.every((s) => s.status === "done")) return "done";
  if (steps.every((s) => s.status === "skipped")) return "skipped";
  if (steps.every((s) => s.status === "pending")) return "idle";
  // Some finished, some still to come: the phase is under way between steps.
  return "running";
}

const PHASE_TONE: Record<PhaseState, StatusTone> = { idle: "neutral", running: "info", done: "ok", failed: "err", skipped: "neutral" };
const PHASE_LABEL_TONE: Record<PhaseState, Tone> = { idle: "faint", running: "ink", done: "mute", failed: "err", skipped: "faint" };
const PHASE_WORD: Record<PhaseState, string> = { idle: "not started", running: "in progress", done: "done", failed: "failed", skipped: "skipped" };
const STEP_TITLE_TONE: Record<StepStatus, Tone> = { pending: "mute", running: "ink", done: "ink", failed: "err", skipped: "faint" };

/** Wall-clock for a finished phase: first step starting to last step ending. */
function phaseSpan(steps: DeploymentStep[]): string | undefined {
  const times = (pick: (s: DeploymentStep) => string | undefined) =>
    steps
      .map((s) => (pick(s) ? new Date(pick(s) as string).getTime() : NaN))
      .filter((ms) => Number.isFinite(ms));
  const starts = times((s) => s.startedAt);
  const ends = times((s) => s.endedAt);
  if (starts.length === 0 || ends.length === 0) return undefined;
  return duration(new Date(Math.min(...starts)).toISOString(), new Date(Math.max(...ends)).toISOString());
}

/** A clock that only runs while a step is running, so its duration counts up live. */
function useRunningClock(active: boolean): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** Finished steps show what they took; a running step counts up; nothing else claims a time. */
function stepTime(step: DeploymentStep, now: string): string | undefined {
  if (!step.startedAt) return undefined;
  if (step.status === "running") return duration(step.startedAt, now);
  if ((step.status === "done" || step.status === "failed") && step.endedAt) return duration(step.startedAt, step.endedAt);
  return undefined;
}

/** A phase on the rail: hollow until it starts, a pulsing dot while it runs, then a check or a cross. */
function PhaseNode({ state }: { state: PhaseState }) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(PHASE_TONE[state]);
  const hollow = state === "idle" || state === "skipped";
  return (
    <View
      style={{
        width: NODE,
        height: NODE,
        borderRadius: NODE / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: hollow ? "transparent" : bg,
        borderWidth: hollow || state === "running" ? 1.5 : 0,
        borderColor: hollow ? t.c.controlRule : fg,
      }}>
      {state === "running" ? <StatusDot tone="info" pulse size={8} /> : null}
      {state === "done" ? <Check size={12} color={fg} strokeWidth={2.5} /> : null}
      {state === "failed" ? <X size={12} color={fg} strokeWidth={2.5} /> : null}
      {state === "skipped" ? <Minus size={12} color={t.c.inkGhost} strokeWidth={2.5} /> : null}
    </View>
  );
}

function StepGlyph({ status }: { status: StepStatus }) {
  const t = useTheme();
  return (
    <View style={{ width: STEP_GLYPH, height: STEP_GLYPH, alignItems: "center", justifyContent: "center" }}>
      {status === "pending" ? <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: t.c.inkGhost }} /> : null}
      {status === "running" ? <StatusDot tone="info" pulse size={8} /> : null}
      {status === "done" ? <Icon icon={Check} tone="ok" size={14} strokeWidth={2.2} /> : null}
      {status === "failed" ? <Icon icon={X} tone="err" size={14} strokeWidth={2.2} /> : null}
      {status === "skipped" ? <Icon icon={Minus} tone="ghost" size={14} strokeWidth={2.2} /> : null}
    </View>
  );
}

function StepRow({ step, now, selected, onPress }: { step: DeploymentStep; now: string; selected: boolean; onPress?: () => void }) {
  const t = useTheme();
  const time = stepTime(step, now);
  const spoken = [step.title, step.status, time, step.detail, step.error].filter(Boolean).join(", ");
  const body = (
    <>
      <StepGlyph status={step.status} />
      <View style={{ flex: 1, gap: t.space.hair }}>
        <Text variant="secondary" tone={STEP_TITLE_TONE[step.status]}>
          {step.title}
        </Text>
        {step.detail ? (
          <Text variant="meta" tone="faint">
            {step.detail}
          </Text>
        ) : null}
        {step.error ? (
          <Text variant="meta" tone="err" selectable>
            {step.error}
          </Text>
        ) : null}
      </View>
      {step.status === "skipped" ? (
        <Text variant="meta" tone="faint">
          skipped
        </Text>
      ) : time ? (
        <Text variant="monoSmall" tone={step.status === "running" ? "mute" : "faint"} tabular style={{ lineHeight: STEP_GLYPH }}>
          {time}
        </Text>
      ) : null}
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.sm, paddingVertical: t.space.xs }}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: t.space.sm,
        minHeight: t.hit,
        paddingVertical: t.space.md,
        paddingHorizontal: t.space.sm,
        marginHorizontal: -t.space.sm,
        borderRadius: t.radius.chip,
        borderCurve: "continuous",
        backgroundColor: pressed || selected ? t.c.press : "transparent",
      })}>
      {body}
    </Pressable>
  );
}

/**
 * The four deployment phases — prepare → provision → release → verify.
 *
 * Full: a vertical timeline. Each phase is a node on the rail with its steps
 * beneath: status glyph, title, what it took, any detail, and the error text
 * when it failed. The rail darkens only behind phases that have finished —
 * progress is never drawn ahead of the engine.
 *
 * `compact`: just the four nodes in a horizontal strip, the active one emphasised.
 */
export function PhaseTimeline({
  steps,
  compact = false,
  onStepPress,
  selectedStepId,
}: {
  steps: DeploymentStep[];
  compact?: boolean;
  /** makes each step a 44pt target — e.g. to open that step's log */
  onStepPress?: (step: DeploymentStep) => void;
  selectedStepId?: string;
}) {
  const t = useTheme();
  const now = useRunningClock(!compact && steps.some((s) => s.status === "running"));

  const phases = PHASES.map((phase) => {
    const own = steps.filter((s) => s.phase === phase.key).sort((a, b) => a.seq - b.seq);
    return { ...phase, steps: own, state: phaseState(own), done: own.filter((s) => s.status === "done").length };
  });
  const spoken = `Deployment progress. ${phases.map((p) => `${p.label} ${PHASE_WORD[p.state]}${p.state === "running" || p.state === "failed" ? `, ${p.done} of ${p.steps.length} steps done` : ""}`).join(". ")}.`;

  if (compact) {
    return (
      <View accessible accessibilityRole="progressbar" accessibilityLabel={spoken} style={{ flexDirection: "row" }}>
        {phases.map((phase, index) => {
          const active = phase.state === "running" || phase.state === "failed";
          const before = phases[index - 1];
          return (
            <View key={phase.key} style={{ flex: 1, alignItems: "center", gap: t.space.sm }}>
              <View style={{ alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: t.space.xs }}>
                <View style={{ flex: 1, height: t.space.hair, borderRadius: 1, backgroundColor: !before ? "transparent" : before.state === "done" ? t.c.ruleStrong : t.c.rule }} />
                <PhaseNode state={phase.state} />
                <View style={{ flex: 1, height: t.space.hair, borderRadius: 1, backgroundColor: index === phases.length - 1 ? "transparent" : phase.state === "done" ? t.c.ruleStrong : t.c.rule }} />
              </View>
              <Text variant="meta" tone={PHASE_LABEL_TONE[phase.state]} numberOfLines={1} style={active ? { fontFamily: t.font.uiSemi } : undefined}>
                {phase.label}
              </Text>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View accessibilityLabel={spoken}>
      {phases.map((phase, index) => {
        const last = index === phases.length - 1;
        const span = phase.state === "done" ? phaseSpan(phase.steps) : undefined;
        const tally = phase.state === "running" || phase.state === "failed" ? `${phase.done}/${phase.steps.length}` : phase.state === "skipped" ? "skipped" : span;
        return (
          <View key={phase.key} style={{ flexDirection: "row", gap: t.space.md }}>
            <View style={{ width: NODE, alignItems: "center" }}>
              <PhaseNode state={phase.state} />
              {last ? null : <View style={{ flex: 1, width: t.space.hair, borderRadius: 1, marginVertical: t.space.xs, backgroundColor: phase.state === "done" ? t.c.ruleStrong : t.c.rule }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : t.space.lg }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md, minHeight: NODE }}>
                <Text variant="label" tone={PHASE_LABEL_TONE[phase.state]}>
                  {phase.label}
                </Text>
                {tally ? (
                  <Text variant="monoSmall" tone="faint" tabular>
                    {tally}
                  </Text>
                ) : null}
              </View>
              {phase.steps.length > 0 ? (
                <View style={{ paddingTop: t.space.xs }}>
                  {phase.steps.map((step) => (
                    <StepRow key={step.id} step={step} now={now} selected={step.id === selectedStepId} onPress={onStepPress ? () => onStepPress(step) : undefined} />
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

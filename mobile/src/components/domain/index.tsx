/**
 * Product-vocabulary components shared across screens (the phone's
 * `src/components/screens` + deploy/inspector pieces). FOUNDATION STUB: prop
 * contracts are stable; the domain-components work package replaces the bodies.
 */
import { View } from "react-native";

import { Chip, StatusDot, Text, type StatusTone } from "@/components/ui";
import { clock, rev, timeAgo, titleCase, usdDelta } from "@/lib/format";
import type { Actor, ChangeItem, DeploymentStatus, DeploymentStep, EnvironmentClass, HealthState, LogLine, ProviderAvailability, ProviderId, ResourceKind, Risk, Role, ServiceKind } from "@/lib/types";
import { useTheme } from "@/theme";

/** Tone for a deployment status. Brand vermilion never means success. */
export function deployTone(status: DeploymentStatus): StatusTone {
  if (status === "succeeded") return "ok";
  if (status === "failed") return "err";
  if (status === "awaiting_approval") return "warn";
  if (status === "cancelled" || status === "rolled_back") return "neutral";
  return "info";
}
export const deployLabel = (status: DeploymentStatus) => ({ succeeded: "Live", awaiting_approval: "Awaiting approval", rolling_back: "Rolling back", rolled_back: "Rolled back" } as Record<string, string>)[status] ?? titleCase(status);
export function healthTone(state: HealthState): StatusTone {
  return state === "healthy" ? "ok" : state === "degraded" ? "warn" : state === "down" ? "err" : "neutral";
}
export const healthLabel = (state: HealthState) => (state === "not_deployed" ? "Not deployed" : titleCase(state));

/** Environment name with its class; production always carries the amber `prod` ring. */
export function EnvChip({ name, envClass }: { name: string; envClass: EnvironmentClass }) {
  return <Chip label={name} tone={envClass === "production" ? "prod" : "neutral"} outline={envClass === "production"} />;
}
export function DeployStatusPill({ status }: { status: DeploymentStatus }) {
  return <Chip label={deployLabel(status)} tone={deployTone(status)} />;
}
export function HealthDot({ state, size }: { state: HealthState; size?: number }) {
  return <StatusDot tone={healthTone(state)} size={size} />;
}
export function RiskBadge({ risk }: { risk: Risk }) {
  return <Chip label={`${titleCase(risk)} risk`} tone={risk === "high" ? "err" : risk === "medium" ? "warn" : "neutral"} />;
}
/** "+$8/mo" — a cost delta. Always an estimate. */
export function CostDelta({ usd: value, size = "meta" }: { usd: number; size?: "meta" | "secondary" | "mono" }) {
  return (
    <Text variant={size === "mono" ? "mono" : size} tone={value > 0 ? "warn" : value < 0 ? "ok" : "mute"} tabular>
      {usdDelta(value)}
    </Text>
  );
}
/** Marks sandbox output. Simulated things say simulated. */
export function SimulatedChip() {
  return <Chip label="Simulated" tone="neutral" outline />;
}
/** Marks a cost as an estimate. */
export function EstimateChip() {
  return <Chip label="Estimate" tone="neutral" outline />;
}
export function RoleChip({ role }: { role: Role }) {
  return <Chip label={titleCase(role)} tone="neutral" />;
}
export const availabilityLabel = (a: ProviderAvailability) => ({ available: "Available", preview: "Preview", planned: "Planned", coming_later: "Coming later" })[a];
export function ProviderBadge({ availability }: { provider?: ProviderId; availability: ProviderAvailability }) {
  return <Chip label={availabilityLabel(availability)} tone={availability === "available" ? "ok" : availability === "preview" ? "info" : "neutral"} outline={availability !== "available"} />;
}
export function RevisionTag({ number }: { number: number | undefined }) {
  return <Chip label={rev(number)} mono />;
}
/** Who did it: a person, the Navigator (violet) or the system. */
export function ActorDot({ actor, showName = true }: { actor: Actor; showName?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
      <StatusDot tone={actor.type === "navigator" ? "nav" : "neutral"} />
      {showName ? (
        <Text variant="secondary" tone="mute">
          {actor.name}
        </Text>
      ) : null}
    </View>
  );
}
export function TimeAgo({ iso, tone = "faint" }: { iso: string | undefined; tone?: "mute" | "faint" }) {
  return (
    <Text variant="meta" tone={tone} tabular>
      {timeAgo(iso)}
    </Text>
  );
}
/** Round glyph for a node of the system graph. */
export function NodeIcon({ size = 36 }: { kind: ServiceKind | ResourceKind | "route"; size?: number; tone?: StatusTone }) {
  const t = useTheme();
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.c.press }} />;
}
/** One line of a plan: op, node, explanation, cost delta, risk. Proposed changes carry the vermilion rail. */
export function ChangeRow({ item }: { item: ChangeItem; expanded?: boolean; onPress?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ padding: t.space.lg, gap: t.space.xs, borderLeftWidth: 3, borderLeftColor: t.c.signal }}>
      <Text variant="bodyStrong">{`${titleCase(item.op)} ${item.nodeName}`}</Text>
      <Text variant="secondary" tone="mute">
        {item.explanation}
      </Text>
      <CostDelta usd={item.costDeltaUsd} />
    </View>
  );
}
/** The four deployment phases (prepare → provision → release → verify) with their steps. */
export function PhaseTimeline({ steps }: { steps: DeploymentStep[]; compact?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.sm }}>
      {steps.map((step) => (
        <Text key={step.id} variant="secondary" tone={step.status === "done" ? "ink" : "mute"}>{`${step.phase} · ${step.title} · ${step.status}`}</Text>
      ))}
    </View>
  );
}
/** Mono log lines. Give it a bounded height or flex parent; it scrolls itself. */
export function LogView({ lines }: { lines: Pick<LogLine, "ts" | "message" | "level">[]; follow?: boolean; height?: number; emptyLabel?: string }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.c.well, borderRadius: t.radius.control, padding: t.space.md }}>
      {lines.map((line, index) => (
        <Text key={index} variant="monoSmall" tone={line.level === "error" ? "err" : "mute"} selectable>{`${clock(line.ts)}  ${line.message}`}</Text>
      ))}
    </View>
  );
}
/** Read-only source (manifest JSON/YAML, Terraform). Horizontal scroll, selectable, copy button. */
export function CodeBlock({ code }: { code: string; language?: "json" | "yaml" | "hcl" | "text"; maxHeight?: number; copyable?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.c.well, borderRadius: t.radius.control, padding: t.space.md }}>
      <Text variant="monoSmall" selectable>
        {code}
      </Text>
    </View>
  );
}
/** Persistent reminder that the demo workspace is sample data with a simulated engine. */
export function DemoBanner() {
  return <Chip label="Demo workspace · simulated" tone="neutral" outline />;
}

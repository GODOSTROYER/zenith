/**
 * Product-vocabulary components shared across screens — the words Zenith uses
 * for its own things (environments, deployments, revisions, plans, actors),
 * each drawn one way everywhere. One component per file; import from here.
 */
export { availabilityLabel, deployLabel, deployTone, healthLabel, healthTone, isDeployInProgress } from "./status";

export { ActorDot } from "./actor-dot";
export { ChangeRow } from "./change-row";
export { CodeBlock } from "./code-block";
export { CostDelta } from "./cost-delta";
export { DemoBanner } from "./demo-banner";
export { DeployStatusPill } from "./deploy-status-pill";
export { EnvChip } from "./env-chip";
export { EstimateChip } from "./estimate-chip";
export { HealthDot } from "./health-dot";
export { LogView } from "./log-view";
export { NodeIcon, nodeKindLabel, type NodeKind } from "./node-icon";
export { PhaseTimeline } from "./phase-timeline";
export { ProviderBadge } from "./provider-badge";
export { RevisionTag } from "./revision-tag";
export { RiskBadge } from "./risk-badge";
export { RoleChip } from "./role-chip";
export { SimulatedChip } from "./simulated-chip";
export { TimeAgo } from "./time-ago";

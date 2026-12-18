/**
 * An offline model of planned operator workflows, using fixed synthetic
 * evidence only. The state carries no service address, credentials, provider
 * result, or operation that persists after the panel closes.
 */
const FIXTURES = {
  restart: {
    title: "Restart rehearsal",
    steps: ["Start fixture replica", "Check fixture health", "Reconnect fixture traffic"],
    failureStep: 1,
    failure: "The fixture replica did not become ready. No running process was restarted.",
  },
  health: {
    title: "Health-check rehearsal",
    steps: ["Prepare fixture workload", "Wait for a fixture response", "Verify fixture response"],
    failureStep: 1,
    failure: "The fixture response timed out. No HTTP request was made.",
  },
  binding: {
    title: "Binding rehearsal",
    steps: ["Resolve fixture target", "Connect to fixture target", "Authenticate against fixture"],
    failureStep: 2,
    failure: "The fixture authentication failed. No endpoint or credential was used.",
  },
  database: {
    title: "Database access rehearsal",
    steps: ["Resolve fixture database", "Connect and authenticate to fixture", "Read synthetic fixture row"],
    failureStep: 2,
    failure: "The fixture denied the read. No database was contacted.",
  },
} as const;

export type RehearsalKind = keyof typeof FIXTURES;
export type RehearsalOutcome = "pass" | "fail";
export interface RehearsalRun {
  kind: RehearsalKind;
  scenario: RehearsalOutcome;
  index: number;
  status: "running" | "passed" | "failed" | "cancelled";
}

export const rehearsalTitle = (kind: RehearsalKind) => FIXTURES[kind].title;

export function startRuntimeRehearsal(kind: RehearsalKind, scenario: RehearsalOutcome): RehearsalRun {
  return { kind, scenario, index: 0, status: "running" };
}

export function advanceRuntimeRehearsal(run: RehearsalRun): RehearsalRun {
  if (run.status !== "running") return run;
  const fixture = FIXTURES[run.kind];
  if (run.scenario === "fail" && run.index === fixture.failureStep) return { ...run, status: "failed" };
  const index = run.index + 1;
  return { ...run, index, status: index === fixture.steps.length ? "passed" : "running" };
}

export function cancelRuntimeRehearsal(run: RehearsalRun): RehearsalRun {
  return run.status === "running" ? { ...run, status: "cancelled" } : run;
}

export function runtimeRehearsalView(run: RehearsalRun) {
  const fixture = FIXTURES[run.kind];
  const steps = fixture.steps.map((label, index) => ({
    label,
    status: index < run.index ? "Complete" :
      index > run.index ? "Not run" :
      run.status === "failed" ? "Failed" : run.status === "running" ? "Next" : "Not run",
  }));
  const outcome = {
    running: "Fixture in progress",
    passed: "Fixture passed. This does not verify your service.",
    failed: fixture.failure,
    cancelled: "Fixture cancelled. No running resources were changed.",
  }[run.status];
  return { steps, outcome };
}

"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SimulatedChip } from "@/components/screens/badges";
import { Group, Row } from "./panel-parts";
import {
  advanceRuntimeRehearsal,
  cancelRuntimeRehearsal,
  rehearsalTitle,
  runtimeRehearsalView,
  startRuntimeRehearsal,
  type RehearsalKind,
  type RehearsalRun,
} from "@/lib/view/runtime-rehearsal";

export function RuntimeRehearsal({ kind, blocked }: { kind: RehearsalKind; blocked?: string }) {
  const [run, setRun] = useState<RehearsalRun | null>(null);
  const view = run ? runtimeRehearsalView(run) : null;

  return <Group title={rehearsalTitle(kind)} action={!blocked && <SimulatedChip title="Synthetic fixture only; no provider or workload is contacted."/>}>
    <p className="text-sm text-ink-mute">Synthetic fixture only. No provider or workload is contacted.</p>
    {blocked ? <p role="status" className="text-sm text-ink-mute">{blocked}</p> : <>
      {view && <div className="space-y-2">
        <p role="status" className="text-sm font-medium">{view.outcome}</p>
        <ol>{view.steps.map(step => <li key={step.label}><Row name={step.label}>{step.status}</Row></li>)}</ol>
      </div>}
      <div className="flex flex-wrap gap-2">
        {run?.status === "running" ? <>
          <Button size="sm" onClick={()=>setRun(previous=>previous ? advanceRuntimeRehearsal(previous) : null)}>Next step</Button>
          <Button size="sm" variant="quiet" onClick={()=>setRun(previous=>previous ? cancelRuntimeRehearsal(previous) : null)}>Cancel rehearsal</Button>
        </> : <>
          <Button size="sm" onClick={()=>setRun(startRuntimeRehearsal(kind,"pass"))}>Start passing fixture</Button>
          <Button size="sm" variant="quiet" onClick={()=>setRun(startRuntimeRehearsal(kind,"fail"))}>Start failing fixture</Button>
        </>}
      </div>
    </>}
  </Group>;
}

"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Box, Cloud, Folder, GitBranch, ListChecks, LogOut, ShieldCheck } from "lucide-react";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useShell } from "@/components/shell/shell-context";
import { TopBarActions } from "@/components/shell/slots";
import { SimulationScreen } from "@/components/panels/simulate";
import { draftSummary, sourceSummary, validationSummary } from "@/components/panels/simulate/scenario-context";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { BackLink } from "@/components/flow/back-link";
import { fmtUsd } from "@/lib/format";
import { phaseOf, returnToReview, subjectOf } from "@/lib/view/guide-sim-model";
import styles from "./simulation.module.css";

const steps = [{ phase: "setup", label: "Setup" }, { phase: "running", label: "Simulate" }, { phase: "results", label: "Results" }] as const;

export default function FocusedSimulation() {
  const search = useSearchParams(), router = useRouter();
  const { slug, env, data } = useSelectedEnv(), { boot } = useShell();
  const [picked, setPicked] = useState<string | null>(null);
  const params = Object.fromEntries(search?.entries() ?? []);
  const parsed = subjectOf(params.subject);
  const subject = parsed === "scale" ? "draft" : parsed; // scaling belongs to the canvas panel
  const phase = phaseOf(params.view || params.step);
  const close = () => router.push(returnToReview(slug, subject, env?.id));
  const set = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams(window.location.search);
    q.set("subject", subject);
    for (const [name, v] of Object.entries(patch)) { if (v === undefined) q.delete(name); else q.set(name, v); }
    router.replace("/p/" + encodeURIComponent(slug) + "/simulate?" + q, { scroll: false });
  };

  const service = data.project.workingManifest.services[0];
  const changeset = env ? data.changesets[env.id] : undefined;
  const connection = boot?.connections.find(c => c.id === env?.connectionId);
  const hosting = { label: "Hosting", value: connection?.label ?? "Not connected", icon: Cloud, detail: env ? "Target region: " + env.region : "No environment selected." };
  const project = { label: "Project", value: data.project.name, icon: Folder, detail: "The working draft for " + data.project.name + "." };
  const checks = validationSummary(data.workingIssues.filter(i => i.level === "error").length);
  const cards = subject === "first-deploy" ? [
    { label: "Source", value: sourceSummary(service), icon: GitBranch, detail: "Source configured for the first service in the working draft." },
    { label: "Service", value: service?.name ?? "Not added", icon: Box, detail: service ? service.kind + " service · " + service.replicas + " configured replica(s)" : "Add a service in setup." },
    hosting,
  ] : subject === "release" ? [
    project, { label: "Checks", value: checks, icon: ListChecks, detail: "Working manifest validation only. Readiness and approval are reviewed before deployment." },
    { label: "Target", value: env?.name ?? "No environment", icon: Cloud, detail: env?.policies.approvalRequired ? "This environment requires approval." : "No required approval is configured for this environment." },
  ] : [
    project, { label: "Draft", value: draftSummary(changeset), icon: GitBranch, detail: changeset?.items[0]?.explanation ?? "There is no staged change to summarize." }, hosting,
  ];
  const selected = cards.find(n => n.label === picked);
  const current = changeset ? changeset.cost?.currentMonthlyUsd ?? (changeset.projectedMonthlyUsd - changeset.totalCostDeltaUsd) : undefined;
  return <div className={styles.screen} data-phase={phase}>
    <TopBarActions><Button variant="quiet" icon={<LogOut size={15} />} onClick={close}>Exit simulation</Button></TopBarActions>
    <div className={styles.toolbar}>
      <BackLink className={styles.back} href={returnToReview(slug, subject, env?.id)} label="Back to review" />
      <ol aria-label="Simulation steps" className={styles.steps}>
        {steps.map(({ phase: p, label }, i) => <li key={p} aria-current={p === phase ? "step" : undefined}>{i+1}　{label}</li>)}
      </ol>
    </div>
    <div className={styles.stage}>
      <span className={styles.safety}><ShieldCheck size={17} aria-hidden />Production unchanged</span>
      <section className={styles.graph} aria-label="Draft affected path">
        <h1>{subject === "first-deploy" ? "First deployment" : subject === "release" ? "Release checks" : "Proposed change"}</h1>
        <p className={styles.project}>{data.project.name}</p>
        <div className={styles.path}>
          {cards.map(({ label, value, icon: Icon }, i) => <button key={label} type="button" className={styles.node}
            onClick={() => setPicked(picked === label ? null : label)} aria-expanded={picked === label} data-highlight={i === 1}>
            <span><Icon size={18} aria-hidden />{label}</span><strong>{value}</strong>
          </button>)}
        </div>
        {selected && <p className={styles.detail} role="status">{selected.detail}</p>}
        <div className={styles.estimate}>
          <span>Monthly estimate</span><strong>{current === undefined ? "Unavailable" : fmtUsd(current)+"/mo"}</strong>
          <ArrowRight size={15} aria-hidden /><strong>{changeset ? fmtUsd(changeset.projectedMonthlyUsd)+"/mo" : "Unavailable"}</strong>
        </div>
      </section>
      <Panel open onClose={close} title="Simulation" className={styles.panel}>
        <SimulationScreen params={{ ...params, subject }} set={set} close={close} />
      </Panel>
    </div>
  </div>;
}

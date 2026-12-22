"use client";
/**
 * Environments — what a revision runs on, and everything about it that can be
 * changed without a deploy.
 *
 * Every control here is plan-first and role-gated at the point it is pressed,
 * not after a dialog has already been walked through. The cards also say what
 * is actually true of each environment right now: which revision is live, when
 * it landed, and how the (simulated) health of that revision reads.
 *
 * This file is the section itself: the list, the one pending action, and the
 * plan-first dialog that runs it. The card, its forms and the create form are
 * next door.
 */
import { useLayoutEffect, useState } from "react";
import type { Role } from "@/lib/actions/core";
import type {
  CloudConnection,
  Deployment,
  Environment,
  EnvironmentClass,
  ManagementMode,
} from "@/lib/domain/types";
import { fmtUsd } from "@/lib/format";
import type { RevisionMeta } from "@/components/screens/project-data";
import { ActionConfirm } from "@/components/screens/shared";
import { useJson } from "@/lib/client/api";
import type { AwsPickerView } from "@/lib/view/aws-ownership";
import { environmentCreateTargets, LOCAL_REHEARSAL_TARGET } from "@/lib/view/environment-create-targets";
import { workspaceAccountsHref } from "@/lib/view/cloud-return";
import { unusableReason, type ProviderInfo } from "../shared";
import { useGate } from "../access";
import { EnvironmentCard } from "./environment-card";
import { NewEnvironmentForm } from "./new-environment-form";

/**
 * The one action waiting for a plan-first confirm. Every control on a card
 * raises one of these instead of running anything itself, so the dialogs live
 * in one place and the cards stay presentational.
 */
export type Pending =
  | { kind: "budget"; env: Environment; value: number | null }
  | { kind: "lifetime"; env: Environment; reviewInHours: number | null; expectedReviewAt: string | null }
  | { kind: "approval"; env: Environment; value: boolean }
  | { kind: "stateful"; env: Environment; value: boolean }
  | { kind: "create"; observedTarget?: string; input: { name: string; class: EnvironmentClass; connectionId?: string; managementMode?: ManagementMode } }
  | { kind: "clone"; env: Environment; name: string }
  | { kind: "update"; env: Environment; input: { name?: string; region?: string } }
  | { kind: "move"; env: Environment; connection: CloudConnection }
  | { kind: "delete"; env: Environment };

export interface EnvironmentsSectionProps {
  workspaceId?: string;
  projectSlug?: string;
  awsOnly?: boolean;
  recordRemoval?: import("@/lib/domain/record-removal").RecordRemovalReview;
  environments: Environment[];
  revisions: RevisionMeta[];
  /** newest deployment per environment, from /api/bootstrap */
  deployments: Deployment[];
  recordedPlacements?:Record<string,import("@/lib/domain/types").RequestedDeploymentPlacement>;
  connections: CloudConnection[];
  providerById: Map<string, ProviderInfo>;
  connectionsLoaded: boolean;
  role: Role | null | undefined;
  projectId: string;
  refresh: () => void;
}

export function EnvironmentsSection({
  recordRemoval,recordedPlacements, workspaceId, projectSlug, awsOnly = false,
  environments,
  revisions,
  deployments,
  connections,
  providerById,
  connectionsLoaded,
  role,
  projectId,
  refresh,
}: EnvironmentsSectionProps) {
  const [candidate, setPending] = useState<Pending | null>(null);
  const gate = useGate();
  const [createReset,setCreateReset]=useState(0);
  const [createOpen,setCreateOpen]=useState(false);
  // A saved healthy product row alone does not prove an eligible AWS placement.
  // Never ask for full provider identities, ARNs or credentials for this form.
  const wire=useJson<{workspaceId?:string;connections:AwsPickerView[]}>(
    createOpen&&awsOnly&&workspaceId&&role==="admin"&&connectionsLoaded ? "/api/platform/v1/connections?view=aws-picker&workspace="+encodeURIComponent(workspaceId) : null,
    30000
  );
  const scopeDenied=awsOnly && (role==="admin" && (!!wire.error && [401,403,404].includes(wire.error.status)));
  const views=awsOnly && !wire.error && wire.data?.workspaceId===workspaceId && Array.isArray(wire.data?.connections) ? wire.data.connections : undefined;
  const targets=environmentCreateTargets({workspaceId,projectId,role,awsOnly,loaded:connectionsLoaded&&!scopeDenied,connections,providers:[...providerById.values()],views});
  const creationTarget=(connectionId?:string)=>targets.find(t=>t.id===(connectionId??LOCAL_REHEARSAL_TARGET));
  const accountsHref=role==="admin" && workspaceId && projectId && !scopeDenied ? workspaceAccountsHref({workspaceId,projectId}) : undefined;
  const done = () => {
    setPending(null);
    refresh();
  };
  const ownedEnvironments = environments.filter(e=>e.projectId===projectId);
  // Authorized shell project, workspace and environment must agree before we
  // give a target, account or event a navigation/action context.
  const scopedConnections = workspaceId ? connections.filter(c=>c.workspaceId===workspaceId) : awsOnly ? [] : connections;
  const counts=new Map<string,number>();
  for(const c of scopedConnections) counts.set(c.id,(counts.get(c.id)??0)+1);
  const uniqueConnections=scopedConnections.filter(c=>counts.get(c.id)===1);
  const connectionById=new Map(uniqueConnections.map(c=>[c.id,c]));
  const openReview=(value:Pending)=>setPending(structuredClone(value));
  // An open preview is not a permanent grant. Re-evaluate its original record
  // against the current snapshot BEFORE mounting its confirming action; then
  // discard it rather than letting ABA restore an obsolete dialog.
  const action: Record<Pending["kind"], string> = {budget:"env.setBudget",lifetime:"env.setLifetime",approval:"env.updatePolicies",
    stateful:"env.updatePolicies",create:"env.create",clone:"env.clone",update:"env.update",move:"env.setConnection",delete:"env.delete"};
  const validReview = (p: Pending): boolean => {
    if (!role || gate(role,action[p.kind]) || (awsOnly && !workspaceId)) return false;
    const matchingConnection=(id:string)=>scopedConnections.filter(c=>c.id===id);
    if(p.kind==="create") {
      const current=creationTarget(p.input.connectionId);
      return !!current?.selectable && current.observation===p.observedTarget &&
        (!awsOnly || !p.input.managementMode || p.input.managementMode==="manual");
    }
    const envs=ownedEnvironments.filter(e=>e.id===p.env.id);
    // Compare all fields a plan drew from. Besides visible metadata, revision,
    // protection, workload mode and lifetime can change the plan's meaning.
    if(envs.length!==1 || JSON.stringify(envs[0])!==JSON.stringify(p.env)) return false;
    if(p.kind==="delete" && (recordRemoval?.environments[p.env.id]!==true || ownedEnvironments.length<2)) return false;
    if(p.kind==="move") {
      if(awsOnly || !connectionsLoaded || p.env.connectionId===p.connection.id) return false;
      const cand=matchingConnection(p.connection.id);
      if(cand.length!==1 || cand[0].label!==p.connection.label || cand[0].lastCheckedAt!==p.connection.lastCheckedAt || cand[0].provider!==p.connection.provider || cand[0].workspaceId!==p.connection.workspaceId ||
        cand[0].region!==p.connection.region || (cand[0].platformConnectionId??null)!==(p.connection.platformConnectionId??null) || unusableReason(cand[0],providerById)) return false;
    }
    return true;
  };
  const pending=candidate && validReview(candidate) ? candidate : null;
  useLayoutEffect(()=>{ if(candidate&&!pending)setPending(null); },[candidate,pending]);

  return (
    <div className="space-y-4">
      <div className="grid gap-4">
        {ownedEnvironments.map((e) => (
          <EnvironmentCard
            key={e.id} workspaceId={workspaceId} projectId={projectId} projectSlug={projectSlug} awsOnly={awsOnly}
            env={e}
            connection={connectionById.get(e.connectionId)}
            connections={scopedConnections}
            providerById={providerById}
            connectionsLoaded={connectionsLoaded}
            revision={revisions.find((r) => r.id === e.deployedRevisionId)}
            recordedPlacement={recordedPlacements ? (recordedPlacements[e.id] ?? null) : undefined}
            deployment={deployments.find((d) => d.projectId === projectId && d.environmentId === e.id)}
            canReviewRemoval={recordRemoval?.environments[e.id]}
            onlyOne={ownedEnvironments.length === 1}
            role={role}
            onPending={openReview}
          />
        ))}
      </div>

      <NewEnvironmentForm
        key={JSON.stringify([workspaceId,projectId,role,awsOnly])}
        checkingAws={createOpen && awsOnly && role==="admin" && !wire.error && wire.loading && !views} resetKey={createReset} onOpenChange={setCreateOpen} awsOnly={awsOnly} targets={targets} accountsHref={accountsHref}
        role={role}
        onSubmit={(input) => {
          const picked=creationTarget(input.connectionId);
          if(picked?.selectable)openReview({kind:"create",input,observedTarget:picked.observation});
        }}
      />

      {pending?.kind === "budget" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.setBudget"
          input={{ environmentId: pending.env.id, budgetUsdMonthly: pending.value }}
          scope={{ projectId, environmentId: pending.env.id }}
          title={
            pending.value === null
              ? `Remove the plan spend alert for ${pending.env.name}`
              : `Set the ${pending.env.name} plan alert to ${fmtUsd(pending.value)}/mo`
          }
          confirmLabel={pending.value === null ? "Remove alert" : "Save alert"}
          onDone={done}
        />
      )}

      {pending?.kind === "lifetime" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.setLifetime"
          input={{
            environmentId: pending.env.id,
            expectedReviewAt: pending.expectedReviewAt,
            reviewInHours: pending.reviewInHours,
          }}
          scope={{ projectId, environmentId: pending.env.id }}
          title={pending.reviewInHours === null ? "Keep this Sandbox persistent" : "Schedule Sandbox preview review"}
          confirmLabel={pending.reviewInHours === null ? "Clear deadline" : "Save review deadline"}
          onDone={done}
        />
      )}

      {pending?.kind === "approval" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.updatePolicies"
          input={{ environmentId: pending.env.id, approvalRequired: pending.value }}
          scope={{ projectId, environmentId: pending.env.id }}
          title={
            pending.value
              ? `Require environment approval for ${pending.env.name}`
              : `Remove the extra approval for ${pending.env.name}`
          }
          confirmLabel={pending.value ? "Require approval" : "Remove environment approval"}
          danger={!pending.value && pending.env.class === "production"}
          typeToConfirm={
            !pending.value && pending.env.class === "production" ? pending.env.name : undefined
          }
          onDone={done}
        />
      )}

      {pending?.kind === "stateful" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.updatePolicies"
          input={{ environmentId: pending.env.id, allowStatefulDeletion: pending.value }}
          scope={{ projectId, environmentId: pending.env.id }}
          title={
            pending.value
              ? `Allow stateful deletion in ${pending.env.name}`
              : `Block stateful deletion in ${pending.env.name}`
          }
          confirmLabel={pending.value ? "Allow stateful deletion" : "Block stateful deletion"}
          danger={pending.value}
          typeToConfirm={
            pending.value && pending.env.class === "production" ? pending.env.name : undefined
          }
          onDone={done}
        />
      )}

      {pending?.kind === "create" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.create"
          input={{ ...pending.input, projectId,reviewCreate:true }}
          scope={{ projectId }}
          title="Review environment"
          confirmLabel="Create environment"
          onDone={()=>{setCreateOpen(false);setCreateReset(n=>n+1);done();}}
        />
      )}

      {pending?.kind === "clone" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.clone"
          input={{ environmentId: pending.env.id, name: pending.name }}
          scope={{ projectId, environmentId: pending.env.id }}
          // The plan states the name the clone actually gets (lowercased,
          // dashed), so the title does not promise the raw text back.
          title={`Clone the ${pending.env.name} environment`}
          confirmLabel="Create the clone"
          onDone={done}
        />
      )}

      {pending?.kind === "update" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.update"
          input={{ environmentId: pending.env.id, ...pending.input }}
          scope={{ projectId, environmentId: pending.env.id }}
          title={`Update ${pending.env.name}`}
          confirmLabel="Apply"
          onDone={done}
        />
      )}

      {pending?.kind === "move" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.setConnection"
          input={{ environmentId: pending.env.id, connectionId: pending.connection.id, reviewTargetChange:true }}
          scope={{ projectId, environmentId: pending.env.id }}
          title="Review target change"
          confirmLabel="Use this account"
          blockedFix={<button type="button" className="text-sm underline" onClick={()=>setPending(null)}>Choose another target</button>}
          onDone={done}
        />
      )}

      {pending?.kind === "delete" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.delete"
          input={{ environmentId: pending.env.id }}
          scope={{ projectId, environmentId: pending.env.id }}
          title={`Delete the ${pending.env.name} environment`}
          confirmLabel="Delete environment"
          danger
          typeToConfirm={pending.env.name}
          onDone={done}
        />
      )}
    </div>
  );
}

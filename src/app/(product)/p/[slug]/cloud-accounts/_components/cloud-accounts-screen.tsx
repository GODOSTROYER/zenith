"use client";
/**
 * 34 Cloud accounts — who hosts this environment's services.
 *
 * Project route (`/p/<slug>/cloud-accounts?env=`): the "Current" row is the
 * selected environment's connection; choosing another connected provider runs
 * the real `env.setConnection` through the plan-first confirm. Workspace route
 * (`/workspace/cloud-accounts`): the same list without "Current"; a connected
 * row opens its health.
 *
 * Region is display-only here: it is the connection's region, labelled from
 * the provider's own list. Changing it stays in Project settings.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import {CustomerDestinationDialog} from "./customer-destination-dialog";
import { AwsOwnershipPanel } from "./aws-ownership-panel";
import { awsOwnershipModel } from "@/lib/view/aws-ownership";
import { AWS_CONNECT_HREF } from "@/lib/view/setup-connections";
import { Activity, LockKeyhole } from "lucide-react";
import { FocusedFlow } from "@/components/flow/focused-flow";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { SettingsDisclosure } from "@/components/ui/settings-disclosure";
import { Chip } from "@/components/ui/chip";
import { Callout } from "@/components/ui/callout";
import { ChoiceList, ChoiceListItem } from "@/components/ui/choice-list";
import {
  cloudAccountRows,
  currentHosting,
  hostingGate,
  isUpcomingCloudOption,
  type CloudAccountRow,
} from "@/lib/view/setup-connections";
import { AvailabilityChip, CloudError, CloudSkeleton, LinkButton, Mark } from "./parts";
import { useCloudData, useCloudHref } from "./use-cloud-data";

type Pending = { kind: "select"; environmentId: string; projectId: string; workspaceId?: string; selectionEpoch?:symbol; connectionId: string; label: string } | { kind: "create-zenith" };

export function CloudAccountsScreen({ awsOnly = false,executionEnabled = false }: { awsOnly?: boolean;executionEnabled?:boolean } = {}) {
  const data = useCloudData(awsOnly);
  const { scope, href, carry, handoff, invalidRequestedEnv, explicitEnv } = useCloudHref();
  const [pending, setPending] = useState<Pending | null>(null);
  const env = scope === "project" && !invalidRequestedEnv && (!awsOnly || explicitEnv===true) ? data.env : undefined;

  const beta=awsOnly ? awsOwnershipModel({scope,workspaceId:data.workspace?.id,project:data.project,env,
    role:data.role,providers:data.providers,connections:data.connections,views:data.pickerViews}) : undefined;
  const selectionKey=JSON.stringify(beta && [scope,data.workspace?.id,env?.id,env?.connectionId,env?.region,env?.managementMode,data.principalId,data.project?.id,data.role,
    beta.accounts.map(a=>[a.id,a.label,a.canSelect,a.region,a.maskedId,a.verifiedAt,a.status])]);
  // Losing a grant dismisses this review permanently; restoring it requires a new click.
  const selectionEpoch=useMemo(()=>Symbol(selectionKey),[selectionKey]);
  const subtitle = beta ? scope==="workspace" ? "Manage this workspace’s AWS connections." :
    beta.environmentName ? "Choose the account for "+beta.environmentName+"’s next deployment." : "Choose an environment before assigning a hosting account."
    : scope==="project" ? "Hosting for this environment." : "Choose where your services run.";
  let body;
  if(data.loading) body=<CloudSkeleton rows={5}/>;
  else if(!data.ready) body=<CloudError error={data.error} onRetry={data.refresh}/>;
  else if(beta) body=<>
    {invalidRequestedEnv && <p className="mb-4 text-[13px] text-ink-mute">The requested environment is unavailable. Choose an environment in project settings before changing hosting.</p>}
    <AwsOwnershipPanel model={beta} managedReviewHref={executionEnabled&&data.principalId&&data.role==="admin"&&data.project&&env ? "/p/"+encodeURIComponent(data.project.slug)+"/setup/review?env="+encodeURIComponent(env.id) : undefined} connectHref={carry(AWS_CONNECT_HREF)} healthHref={(id)=>href("health/"+encodeURIComponent(id))}
      onSelect={id=>{const row=beta.accounts.find(a=>a.id===id); if(!env||!data.workspace||!row?.canSelect) return;
        setPending({kind:"select",selectionEpoch,workspaceId:data.workspace.id,environmentId:env.id,projectId:env.projectId,connectionId:row.id,label:row.label});
      }}/>
  </>;
  else {
    const rows = cloudAccountRows({ providers: data.providers, connections: data.connections, env, role: data.role, awsOnly });
    const active = rows.filter((row) => !isUpcomingCloudOption(row.providerId, awsOnly));
    const future = rows.filter((row) => isUpcomingCloudOption(row.providerId, awsOnly));
    const current = scope === "project" ? currentHosting(data.providers, data.connections, env) : null;
    const gate = hostingGate(data.role);
    body = (
      <>
        {invalidRequestedEnv && <p className="mb-4 text-[13px] text-ink-mute">The requested environment is unavailable. Choose an environment in project settings before changing hosting.</p>}
        {gate && data.role !== undefined && (
          <Callout tone="info" compact className="mb-4">
            {scope === "project"
              ? "You can see where this project is hosted. Only a workspace admin can change it."
              : "You can see this workspace's cloud accounts. Only a workspace admin can connect or change them."}
          </Callout>
        )}
        <ChoiceList label="Hosting options">
          {scope === "project" && (
            <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-[22px] pt-5 pb-1 text-[13px]">
              <span className="text-ink-mute">Current</span>
              <span className="min-w-0 text-right">
                {current ? (
                  <>
                    <span className="font-semibold text-ink">{current.provider}</span>
                    {current.region && (
                      <>
                        <span aria-hidden="true" className="px-1.5 text-ink-faint">
                          ·
                        </span>
                        <span className="text-ink-mute">{current.region}</span>
                      </>
                    )}
                  </>
                ) : (
                  <span className="text-ink-mute">
                    {env ? `No connection found for ${env.name}` : "No environment selected"}
                  </span>
                )}
              </span>
              <span aria-hidden="true" className="mt-4 block h-px w-full bg-line" />
            </li>
          )}
          {active.map((row) => (
            <Row
              key={row.providerId}
              row={row}
              connectHref={carry}
              healthHref={(id) => href(`health/${encodeURIComponent(id)}`)}
              roleGated={Boolean(gate)}
              onSelect={(connectionId) => {
                if (!env) return;
                const conn = data.connections.find((c) => c.id === connectionId);
                setPending({ kind: "select", environmentId: env.id, projectId: env.projectId, connectionId, label: conn?.label ?? row.title });
              }}
              onCreateZenith={() => setPending({ kind: "create-zenith" })}
            />
          ))}
          {future.length > 0 && <li className="border-t border-line bg-bg2 px-[22px] py-4">
            <div className="flex items-center justify-between gap-2"><span className="text-[12px] font-medium text-ink-mute">Other providers</span><Chip tone="neutral">Coming soon</Chip></div>
            <ul aria-label="Unavailable providers" className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1">
              {future.map(row=><li key={row.providerId}>
                <button type="button" disabled className="flex w-full cursor-not-allowed items-center gap-2.5 py-2 text-left text-[13px] text-ink-mute">
                  <span aria-hidden className="inline-flex h-5 w-5 shrink-0 items-center justify-center opacity-60 saturate-0 [&_img]:max-h-5 [&_img]:max-w-5 [&_svg]:h-5 [&_svg]:w-5"><Mark kind={row.mark}/></span>
                  <span className="min-w-0">{row.title}{row.current && <span className="block text-[11px]">In use</span>}</span>
                </button>
              </li>)}
            </ul>
          </li>}
        </ChoiceList>
      </>
    );
  }

  return (
    <FocusedFlow title="Cloud accounts" subtitle={subtitle} ground="canvas" width="wide">
      {body}
      {scope === "workspace" && handoff && <LinkButton href={handoff.href} block className="mt-4">{handoff.label}</LinkButton>}
      {beta ? <div className="mt-4 text-[13px]"><Link className="rounded-sm text-ink-mute underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus" href={href("health")}>Connection health</Link></div>
        : <><div className="mt-5"><SettingsDisclosure title="Hosting details"><p className="flex items-start gap-2 text-[13px] leading-relaxed text-ink-mute"><LockKeyhole size={14} aria-hidden="true" className="mt-0.5 shrink-0"/>Use your own cloud account or an available managed connection. Choosing an account is separate from deploying.</p></SettingsDisclosure></div>
        <LinkButton href={href("health")} block className="mt-2" icon={<Activity aria-hidden="true" className="h-4 w-4" strokeWidth={1.75}/>}>Connection health</LinkButton></>}
      {pending?.kind === "select" && !hostingGate(data.role) && env && pending.environmentId === env.id && pending.projectId === env.projectId && (!beta || (pending.selectionEpoch===selectionEpoch && data.workspace?.id===pending.workspaceId && beta.accounts.some(a=>a.id===pending.connectionId && a.canSelect && a.label===pending.label))) && (
        executionEnabled&&awsOnly?(data.principalId&&data.workspace&&data.project?
        <CustomerDestinationDialog key={JSON.stringify([data.principalId,env.id,pending.connectionId])} scope={{workspaceId:data.workspace.id,principalId:data.principalId,projectId:data.project.id,environmentId:env.id,productConnectionId:pending.connectionId}} label={pending.label} onClose={()=>setPending(null)} onSaved={()=>{setPending(null);data.refresh();}}/>:<p role="status">Sign in again to review this customer AWS destination.</p>):
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.setConnection"
          input={{ environmentId: env.id, connectionId: pending.connectionId,reviewTargetChange:true }}
          scope={{ projectId: env.projectId, environmentId: env.id }}
          title={`Use ${pending.label} for ${beta?.environmentName ?? env.name}’s next deployment?`}
          description="This changes the saved account for a future deployment. It does not deploy, move, or delete anything already running."
          confirmLabel="Use this account"
          onDone={() => setPending(null)}
        />
      )}
      {!awsOnly && pending?.kind === "create-zenith" && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="connection.createZenith"
          input={{}}
          scope={env ? { projectId: env.projectId } : undefined}
          title="Use the Zenith-managed platform"
          description="This records a connection that holds nothing of yours. Check it afterwards, then choose it here for an environment."
          confirmLabel="Connect"
          onDone={() => setPending(null)}
        />
      )}
    </FocusedFlow>
  );
}

function Row({
  row,
  healthHref,
  connectHref,
  roleGated,
  onSelect,
  onCreateZenith,
}: {
  row: CloudAccountRow;
  healthHref: (connectionId: string) => string;
  connectHref: (path: string) => string;
  roleGated: boolean;
  onSelect: (connectionId: string) => void;
  onCreateZenith: () => void;
}) {
  const trailing = (
    <span className="flex items-center gap-2">
      {row.current && <span className="text-[13px] font-medium text-ink-mute">In use</span>}
      <AvailabilityChip label={row.availability} />
    </span>
  );
  const common = {
    title: row.title,
    description: row.description,
    mark: <Mark kind={row.mark} />,
    trailing: row.current || row.availability ? trailing : undefined,
  };
  const action = row.action;
  if (action.kind === "view") return <ChoiceListItem {...common} href={healthHref(action.connectionId)} />;
  if (row.disabledReason || action.kind === "none")
    return (
      <ChoiceListItem
        {...common}
        disabled
        // the role note sits once above the list; per-row reasons are for the provider itself
        disabledReason={
          (roleGated && action.kind !== "none") || row.disabledReason === row.description ? undefined : row.disabledReason
        }
      />
    );
  if (action.kind === "select") return <ChoiceListItem {...common} onClick={() => onSelect(action.connectionId)} />;
  if (action.kind === "connect") return <ChoiceListItem {...common} href={connectHref(action.href)} />;
  return <ChoiceListItem {...common} onClick={onCreateZenith} />;
}

"use client";
/**
 * The three forms a card opens inline — rename/move region, clone, and change
 * connection — and the frame they share. Each one only reports what the
 * operator chose; the section turns that into a plan-first confirm.
 */
import Link from "next/link";
import { targetDisplay,indistinguishableTarget } from "@/lib/view/environment-target-identity";
import { EnvironmentTargetComparison } from "./environment-target-comparison";
import { useState, type ReactNode } from "react";
import type { CloudConnection, Environment } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { type ProviderInfo } from "../shared";

/* --------------------------------- forms ---------------------------------- */

export function InlineForm({
  children,
  onCancel,
  submit,
  label,
  preview,
}: {
  children: ReactNode;
  onCancel: () => void;
  submit: ReactNode;
  label: string;
  preview: () => void;
}) {
  return (
    <form aria-label={label} className="mt-5 rounded-card border border-line bg-bg1 p-4" onSubmit={(event) => { event.preventDefault(); preview(); }}>
      {children}
      <div className="mt-4 flex gap-2">
        {submit}
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function RenameForm({
  env,
  provider,
  onCancel,
  onSubmit,
}: {
  env: Environment;
  provider: ProviderInfo | undefined;
  onCancel: () => void;
  onSubmit: (input: { name?: string; region?: string }) => void;
}) {
  const [name, setName] = useState(env.name);
  const [region, setRegion] = useState(env.region);
  const trimmed = name.trim();
  const unchanged = trimmed === env.name && region === env.region;
  const regions = provider?.regions ?? [];

  return (
    <InlineForm
      label="Edit environment metadata"
      preview={() => {
        if (!trimmed || trimmed.length > 40 || unchanged) return;
        onSubmit({ name: trimmed === env.name ? undefined : trimmed, region: region === env.region ? undefined : region });
      }}
      onCancel={onCancel}
      submit={
        <Button
          disabled={!trimmed || trimmed.length > 40 || unchanged}
          disabledReason={!trimmed ? "Give the environment a name." : "Nothing has changed yet."}
          type="submit"
        >
          Preview changes
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Name"
          help="Review the metadata change before applying it. A preview does not deploy your app."
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </Field>
        <Field
          label="Region"
          help={
            regions.length
              ? "The regions this environment's provider exposes."
              : "This provider exposes no region list, so the value is a label."
          }
        >
          {regions.length ? (
            <Select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              options={regions.map((r) => ({ value: r.id, label: `${r.id} · ${r.label}` }))}
            />
          ) : (
            <Input value={region} onChange={(e) => setRegion(e.target.value)} mono />
          )}
        </Field>
      </div>
    </InlineForm>
  );
}

export function CloneForm({
  env,
  onCancel,
  onSubmit,
}: {
  env: Environment;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(`${env.name.slice(0,35)}-copy`);
  const trimmed = name.trim();

  return (
    <InlineForm
      label="Preview an environment copy"
      preview={() => { if (trimmed && trimmed.length <= 40 && trimmed !== env.name) onSubmit(trimmed); }}
      onCancel={onCancel}
      submit={
        <Button
          disabled={!trimmed || trimmed.length > 40 || trimmed === env.name}
          disabledReason={
            trimmed ? "The clone needs a different name." : "Give the new environment a name."
          }
          type="submit"
        >
          Preview clone
        </Button>
      }
    >
      <Field
        label="New environment name"
        help={`Copies ${env.name}'s class, connection, region, budget and deploy policy. Nothing is deployed to the copy.`}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </Field>
    </InlineForm>
  );
}

export function MoveForm({env,connections,providerById,onCancel,onSubmit,workspaceAccountsHref,canManageAccounts=false}:{
  env: Environment; connections: CloudConnection[]; providerById: Map<string,ProviderInfo>; onCancel:()=>void;
  onSubmit:(connection:CloudConnection)=>void; workspaceAccountsHref?:string; canManageAccounts?:boolean;
}) {
  const [choice,setChoice]=useState<{id:string;observed:string;display:ReturnType<typeof targetDisplay>;outdated?:boolean}>();
  const id=choice?.id??"";
  const byId=(id:string)=>connections.filter(c=>c.id===id);
  const current=byId(env.connectionId).length===1 ? byId(env.connectionId)[0] : undefined;
  const others=connections.filter((c,i,a)=>c.id!==env.connectionId && a.findIndex(item=>item.id===c.id)===i);
  const proposed=others.find(c=>c.id===id);
  const reason=(c:CloudConnection):string|undefined=>{
    if(byId(c.id).length!==1 || connections.some(other=>other.id!==c.id && indistinguishableTarget(other,c))) return "Account identity is ambiguous. Choose a distinct account.";
    if(c.revokedAt) return "Access was revoked. Choose another account.";
    if(c.status!=="healthy") return "The connection has not passed its check. Choose another account.";
    if(providerById.get(c.provider)?.availability!=="available") return "This provider is unavailable. Choose another account.";
  };
  const observation=(c:CloudConnection)=>JSON.stringify([c.id,c.workspaceId,c.label,c.region,c.provider,c.platformConnectionId,c.createdAt,c.lastCheckedAt,c.status,c.revokedAt]);
  const changed=!!choice && (!proposed || !!reason(proposed) || observation(proposed)!==choice.observed);
  if (choice && changed && !choice.outdated) setChoice({...choice,outdated:true});
  const stale=!!choice && (changed || choice.outdated);
  const why=stale ? proposed ? reason(proposed) ?? "This account changed. Choose the target again for a fresh review." : "This account is no longer available. Choose another." : undefined;
  const outdatedValue="!outdated-target";
  const optionLabel=(c:CloudConnection)=>{
    const who=targetDisplay(c),why=reason(c);
    const duplicate=others.some(o=>o.id!==c.id && targetDisplay(o).label.toLowerCase()===who.label.toLowerCase());
    return [who.label, ...(duplicate && who.region ? [who.region] : []), ...(why ? [c.revokedAt ? "revoked" : "unavailable"] : [])].join(" · ");
  };
  const usable=others.filter(c=>!reason(c));
  const recovery=!!why || usable.length===0;
  return <InlineForm label="Change next deployment target" onCancel={onCancel}
    preview={()=>{if(proposed && !why)onSubmit(proposed);}}
    submit={<Button disabled={!proposed || !!why} disabledReason={why ?? (usable.length ? "Choose a proposed target first." : "No eligible alternate target is available.")} type="submit">Review target change</Button>}>
    <h4 className="font-medium text-sm text-ink">Change next deployment target</h4>
    <p className="mt-1 mb-3 text-[13px] text-ink-mute">Only future deployments use the new account. Running resources stay where they are.</p>
    <EnvironmentTargetComparison current={current ? targetDisplay(current) : undefined} proposed={choice?.display} state={id ? why ? "unavailable" : "eligible" : "none"}/>
    <div className="mt-3 max-w-[32rem]"><Field label="Replacement account" error={why} help={!why && !usable.length ? "No eligible alternate account is available in this workspace." : undefined}>
      <Select commitOnTab={false} value={stale ? outdatedValue : id} onChange={e=>{
        const candidate=others.find(c=>c.id===e.target.value);if(candidate && !reason(candidate))setChoice({id:candidate.id,display:targetDisplay(candidate),observed:observation(candidate)});
      }} placeholder="Choose an account"
        options={[...(stale ? [{value:outdatedValue,label:(choice?.display.label??"Previously selected account")+" · "+(proposed?.revokedAt ? "revoked" : "unavailable"),disabled:true}] : []),
          ...others.map(c=>({value:c.id,label:optionLabel(c),disabled:!!reason(c)}))]}/>
    </Field></div>
    {recovery && <p className="mt-2 text-xs text-ink-mute">{canManageAccounts && workspaceAccountsHref ?
      <Link href={workspaceAccountsHref} className="rounded-sm text-signal-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus">Manage workspace accounts</Link> :
      "Ask a workspace admin to check the connection."}</p>}
  </InlineForm>;
}

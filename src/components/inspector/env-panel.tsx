"use client";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SectionTitle } from "@/components/screens/shared";
import { useSecrets, type SecretsView } from "@/lib/client/secrets";
import { isManifestConfigKey, manifestScopeLabel } from "@/lib/view/service-config-comparison";
import { SECRET_KEY_RE } from "@/lib/importers/types";
import { isReservedEnvironmentSecretRef } from "@/lib/secrets/refs";
import { PROJECT_SECRET_SCOPE_NOTICE } from "@/lib/view/draft-variable-plan";
import { PlanFirst } from "./plan-first";
import type { Service } from "@/lib/domain/types";

type Entry = Service["env"][number];
type Change = "added" | "changed";
type EntryKind = "literal" | "reference";
const entryKind = (entry:Entry): EntryKind | undefined =>
  typeof entry.value === "string" && entry.secretRef === undefined ? "literal" :
  typeof entry.secretRef === "string" && entry.secretRef.length>0 && entry.value===undefined ? "reference" : undefined;

interface RowProps {
  entry:Entry; kind:EntryKind; serviceId:string; store?:SecretsView; readError:boolean;
  editable:boolean; collision:boolean; change?:Change; refresh:()=>void;
}

/** Draft values and secret reference contents do not belong in a comparison, label, hint or tooltip. */
function EntryRow({entry,kind,serviceId,store,readError,editable,collision,change,refresh}:RowProps){
  const reasonId=useId();
  const [opened,setOpened]=useState(false), [value,setValue]=useState(""), [touched,setTouched]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null), editingField=useRef<HTMLInputElement>(null);
  const returnFocus=useRef(false);
  const isRef=kind==="reference", ours=entry.secretRef?.startsWith("vault:")===true;
  const matching=store?.secrets.filter(s=>s&&s.ref===entry.secretRef);
  const held=matching?.length===1 && matching[0].exists===true;
  const reserved=isRef&&isReservedEnvironmentSecretRef(entry.secretRef);
  const mutable=editable&&!collision&&!reserved;
  const status= !isRef? "Literal" : reserved ? "Environment secret declaration" : !ours ? "External reference" :
    !editable ? "Secret reference" : readError ? "Store not checked" : !store ? "Store not checked" :
    !store.configured ? "Secret store unavailable" : (matching?.length??0)>1 ? "Store metadata unclear" : held ? "Stored secret" : "Value not stored";
  const accessDetail=collision?"Also supplied by a connection. Resolve the duplicate before editing.":
    !isRef?undefined:reserved?"This declaration cannot be edited here. Enrollment and delivery are not confirmed.":!ours?"Rotate in your own secret manager.":
    readError||!store?"Secret store status is unavailable.":!store.configured?"The workspace secret store is not configured.":
    (matching?.length??0)>1?"The stored reference cannot be identified uniquely.":undefined;
  const canSet=mutable && (!isRef || (ours&&!!store?.configured&&!readError&&(matching?.length??0)<=1));
  const rowAction=isRef?held?"Rotate":"Set value":"Edit";
  useLayoutEffect(()=>{if(opened)editingField.current?.focus();else if(returnFocus.current){returnFocus.current=false;trigger.current?.focus();}},[opened]);
  const close=()=>{returnFocus.current=true;setValue("");setTouched(false);setOpened(false);};
  const canReview=isRef?!!value:touched&&value!==entry.value;
  return <li aria-label={entry.key} className="min-w-0 space-y-1 px-3 py-2">
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="min-w-0 break-all font-mono text-xs text-ink">{entry.key}</span>
      <span className="text-xs text-ink-mute">{status}{change? " · "+(change==="added"?"Added":"Changed"):""}</span>
    </div>
    {accessDetail && (editable||collision) && <p id={reasonId} className="text-xs text-ink-mute">{accessDetail}</p>}
    {mutable && <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {opened && canSet ? <div className="w-full space-y-2" onKeyDown={e=>{if(e.key==="Escape"&&!e.defaultPrevented){e.preventDefault();e.stopPropagation();close();}}}>
        <Field label={(isRef?"New secret value for ":"Replacement value for ")+entry.key}
          help={isRef?PROJECT_SECRET_SCOPE_NOTICE:"The existing literal is not shown. Type a replacement; use a secret for credentials."}>
          <Input ref={editingField} type={isRef?"password":"text"} value={value} mono
            autoComplete="off" spellCheck={false} onChange={e=>{setValue(e.target.value);setTouched(true);}}/>
        </Field>
        {!isRef && value==="" && !touched && <Button size="sm" variant="link" onClick={()=>setTouched(true)}>Use an empty value</Button>}
        <PlanFirst privateVariable actionId={isRef?(held?"system.rotateSecret":"system.setSecret"):"system.setEnvVar"}
          input={isRef?{serviceId,key:entry.key,secretValue:value}:{serviceId,key:entry.key,value}}
          label={"Review "+(isRef?"secret change":"value change")+" for "+entry.key} variant="quiet"
          disabled={!canReview} disabledReason={isRef?"Enter a new value first.":"Choose a replacement different from the current value."}
          onDone={()=>{close();if(isRef)refresh();}} onCancel={close}/>
      </div> : <>
        {(!isRef||ours) && <Button ref={trigger} size="sm" variant="ghost"
          aria-label={rowAction+" "+entry.key} aria-expanded={false}
          aria-describedby={accessDetail?reasonId:undefined}
          disabled={!canSet} disabledReason={accessDetail} onClick={()=>{setValue("");setTouched(false);setOpened(true);}}>{rowAction}</Button>}
        <PlanFirst privateVariable actionId={isRef?"system.removeSecret":"system.setEnvVar"}
          input={isRef?{serviceId,key:entry.key}:{serviceId,key:entry.key,value:null}}
          label="Remove" accessibleLabel={"Remove "+entry.key} variant="ghost" onDone={isRef?refresh:undefined}/>
      </>}
    </div>}
  </li>;
}

export interface EnvPanelProps {
  service:Service; segment?:"variables"|"secrets"; canEdit?:boolean; workspaceId?:string;
  localFilePreview?:ReactNode; bindingKeys?:readonly string[]; changeByKey?:ReadonlyMap<string,Change>;
}
export function EnvPanel({service,segment,canEdit=false,workspaceId,bindingKeys=[],changeByKey,localFilePreview}:EnvPanelProps){
  const editable=canEdit&&!!workspaceId;
  const inspectStore=editable&&segment!=="variables";
  const {store:observed,error,refresh}=useSecrets(workspaceId,inspectStore);
  const store=inspectStore && !error && observed?.workspaceId===workspaceId && Array.isArray(observed?.secrets) ? observed : undefined;
  const [key,setKey]=useState(""),[value,setValue]=useState(""),[secretKey,setSecretKey]=useState(""),[secretValue,setSecretValue]=useState("");
  const available=store?.configured===true;
  const [knownStore,setKnownStore]=useState(available);
  if(knownStore!==available){setKnownStore(available);setSecretValue("");}
  const records:Array<Entry>=Array.isArray(service.env)?service.env.filter(e=>e&&typeof e==="object"):[];
  const counts=new Map<string,number>(); for(const e of records)counts.set(e.key,(counts.get(e.key)??0)+1);
  const valid=records.filter(e=>isManifestConfigKey(e.key)&&counts.get(e.key)===1&&entryKind(e));
  const invalid=!Array.isArray(service.env)||valid.length!==service.env.length;
  const visible=valid.filter(e=> !segment || (segment==="secrets"?entryKind(e)==="reference":entryKind(e)==="literal"));
  const newError=(s:string,literal:boolean)=>{
    const k=s.trim();
    if(!k)return undefined;
    if(!isManifestConfigKey(k))return "Use a name of at most 128 letters, digits and underscores, starting with a letter or underscore.";
    if(counts.has(k))return "This name already exists in the service draft. Use its row to edit it.";
    if(bindingKeys.includes(k))return "A connection already supplies this name. Use a different name.";
    if(literal&&SECRET_KEY_RE.test(k))return "Use the Secrets section for this name.";
    return undefined;
  };
  const keyError=newError(key,true),secretError=newError(secretKey,false);
  const title=segment==="secrets"?"Draft secret references":segment==="variables"?"Draft variables":"Draft variables and secrets";
  const subject=manifestScopeLabel(service.name,""); const suffix=subject?" for "+subject:"";
  const storeOff=!store?.configured, safeScope=editable&&!invalid;
  return <div className="min-w-0 space-y-4" data-config-entries>
    <div className="space-y-2">
      <SectionTitle>{title+suffix}</SectionTitle>
      {segment==="variables"&&localFilePreview}
      {invalid && <p className="text-xs text-ink-mute">Some draft entries are invalid or repeat a name. Repair the manifest before editing configuration.</p>}
      {visible.length>0 ? <ul aria-label={title} className="min-w-0 divide-y divide-line rounded-card border border-line">
        {visible.map(e=><EntryRow key={JSON.stringify([workspaceId,service.id,e.key,entryKind(e),safeScope,available,!!error])} entry={e} kind={entryKind(e)!}
          editable={safeScope} collision={bindingKeys.includes(e.key)} serviceId={service.id} store={store} readError={!!error}
          change={changeByKey?.get(e.key)} refresh={refresh}/>)}
      </ul>:!invalid && <p className="text-sm text-ink-mute">{segment==="secrets"?"No draft secret references.":"No draft variables."}</p>}
    </div>
    {safeScope&&segment!=="secrets" && <details className="space-y-3 border-t border-line pt-3">
      <summary className="cursor-pointer py-1 text-sm font-semibold">Add a variable</summary>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <Field label="Variable name" required error={keyError}><Input value={key} mono autoComplete="off" spellCheck={false} onChange={e=>setKey(e.target.value)} placeholder="LOG_LEVEL"/></Field>
        <Field label="Literal value" help="Do not enter a password or API key."><Input value={value} mono autoComplete="off" onChange={e=>setValue(e.target.value)} placeholder="info"/></Field>
      </div>
      <PlanFirst privateVariable actionId="system.setEnvVar" input={{serviceId:service.id,key:key.trim(),value}} label="Review new variable"
        disabled={!key.trim()||!!keyError} disabledReason={keyError??"Enter a variable name."} onDone={()=>{setKey("");setValue("");}}/>
    </details>}
    {safeScope&&segment!=="variables" && <details className="space-y-3 border-t border-line pt-3">
      <summary className="cursor-pointer py-1 text-sm font-semibold">Add a secret</summary>
      <p className="text-xs text-ink-mute">{storeOff?"The secret store is unavailable. You can record a reference without a value.":"The draft records only a reference; leave the value blank to record a reference without storing a value."}</p>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <Field label="Secret name" required error={secretError}><Input value={secretKey} mono autoComplete="off" spellCheck={false} onChange={e=>setSecretKey(e.target.value)} placeholder="API_KEY"/></Field>
        <Field label="Secret value" help={storeOff?"Unavailable until the workspace secret store is ready.":PROJECT_SECRET_SCOPE_NOTICE}>
          <Input type="password" value={storeOff?"":secretValue} mono autoComplete="off" disabled={storeOff} onChange={e=>setSecretValue(e.target.value)}/>
        </Field>
      </div>
      <PlanFirst privateVariable actionId="system.setSecret" input={{serviceId:service.id,key:secretKey.trim(),...(!storeOff&&secretValue?{secretValue}:{})}}
        label={!storeOff&&secretValue?"Review stored secret":"Review new reference"} disabled={!secretKey.trim()||!!secretError} disabledReason={secretError??"Enter a secret name."}
        onDone={()=>{setSecretKey("");setSecretValue("");refresh();}}/>
    </details>}
  </div>;
}

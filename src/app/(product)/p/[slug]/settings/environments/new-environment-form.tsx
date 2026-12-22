"use client";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ExternalLink, Plus } from "lucide-react";
import type { Role } from "@/lib/actions/core";
import type { EnvironmentClass, ManagementMode } from "@/lib/domain/types";
import { MANAGEMENT_MODES, MANAGEMENT_MODE_ORDER } from "@/lib/domain/management-modes";
import { LOCAL_REHEARSAL_TARGET, type NewEnvironmentTarget } from "@/lib/view/environment-create-targets";
import { SettingsDisclosure } from "@/components/ui/settings-disclosure";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useGate } from "../access";
import { NewEnvironmentMode } from "./new-environment-mode";

export type NewEnvironmentInput = { name: string; class: EnvironmentClass; connectionId?: string; managementMode?: ManagementMode };
interface Props {
  targets: readonly NewEnvironmentTarget[]; role: Role | null | undefined; awsOnly: boolean;
  accountsHref?: string; checkingAws?:boolean; resetKey?: number; onOpenChange?:(open:boolean)=>void; onSubmit: (input: NewEnvironmentInput) => void;
}
const OUTDATED = "!previous-target"; // Not a record ID or an action input.
const betaModes: readonly ManagementMode[] = ["manual"];
const fingerprint = (t: NewEnvironmentTarget) => JSON.stringify([t.id,t.kind,t.label,t.region??null,t.observation??null]);
const optionText = (t:NewEnvironmentTarget) => t.kind==="sandbox"
  ? `${t.label} · rehearsal only` : [t.label,t.region].filter(Boolean).join(" · ");
type Picked = {id:string;kind:NewEnvironmentTarget["kind"];fingerprint:string;outdated:boolean};

/** An authoritatively successful create resets the inner draft. A declined
 * review does not. The parent keys this boundary to the caller/project. */
export function NewEnvironmentForm(props: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const reset = props.resetKey ?? 0;
  const previousReset = useRef(reset);
  useLayoutEffect(()=>{
    if (previousReset.current === reset) return;
    previousReset.current = reset;
    const focused = document.activeElement;
    if (!focused || focused===document.body || focused.closest('[role="dialog"]')) trigger.current?.focus({preventScroll:true});
  },[reset]);
  return <FormDraft key={JSON.stringify([reset,props.role])} {...props} trigger={trigger}/>;
}

function FormDraft({targets,role,awsOnly,accountsHref,checkingAws=false,onSubmit,onOpenChange,trigger}:Props&{trigger:RefObject<HTMLButtonElement|null>}) {
  const gate = useGate();
  const panelId = useId(), nameInput=useRef<HTMLInputElement>(null), targetField=useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [name,setName]=useState(""), [touched,setTouched]=useState(false);
  const [klass,setKlass]=useState<EnvironmentClass>("staging"), [mode,setMode]=useState<ManagementMode>();
  const [picked,setPicked] = useState<Picked>(), prevOpen=useRef(false);
  const modeArea=useRef<HTMLDivElement>(null);
  const createGate=gate(role,"env.create") ?? (awsOnly && role!=="admin" && role!=="editor" ? "An editor or admin can create environments." : undefined);
  const matches = picked ? targets.filter(t=>t.id===picked.id) : [];
  const current = matches.length===1 ? matches[0] : undefined;
  const pendingPick = !!picked && !picked.outdated && picked.kind==="aws" && checkingAws;
  const changed = !!picked && !pendingPick && (!current?.selectable || fingerprint(current)!==picked.fingerprint);
  // An observed withdrawal stays visible even if a later read returns an
  // identical ID. Only a fresh intentional pick may re-enable Review.
  if (picked && changed && !picked.outdated) setPicked({...picked,outdated:true});
  const stale=!!picked && (changed || picked.outdated);
  const options = awsOnly ? betaModes : MANAGEMENT_MODE_ORDER;
  const modeInvalid = !!mode && !options.includes(mode);
  const shownTargets=checkingAws ? targets.filter(t=>t.kind!=="aws") : targets;
  const cleanName = name.trim(), available=shownTargets.some(t=>t.selectable);
  const targetIssue = stale ? (current?.selectable ? "This selection needs a fresh review. Choose a target again." : "Choose another available target.") :
    !available && !checkingAws ? "No target is available to select here." : undefined;
  const blocked=createGate ?? (pendingPick ? "Wait for the saved AWS account details." : undefined) ?? (stale ? "Choose a valid deploy target." : undefined) ??
    (!picked || !current?.selectable ? "Choose a deploy target." : undefined) ??
    (!cleanName ? "Enter an environment name." : undefined) ?? (modeInvalid ? "Choose a supported mode or decide later." : undefined);
  const lacksCloudChoice = awsOnly && !targets.some(t=>t.kind==="aws" && t.selectable) && (!picked || current?.kind!=="sandbox");
  const showRepair = !checkingAws && (!available || stale || lacksCloudChoice);
  const repairHref = role==="admin" && accountsHref && /^\/workspace\/cloud-accounts(?:\?|$)/.test(accountsHref) ? accountsHref : undefined;

  useLayoutEffect(()=>{
    if (open) nameInput.current?.focus({preventScroll:true});
    else if (prevOpen.current) trigger.current?.focus({preventScroll:true});
    prevOpen.current=open;
  },[open,trigger]);
  const cancel=()=>{setName("");setTouched(false);setKlass("staging");setMode(undefined);setPicked(undefined);setOpen(false);onOpenChange?.(false);};
  const pick = (id:string)=>{
    const selected=targets.filter(t=>t.id===id);
    if(selected.length===1 && selected[0].selectable && !(checkingAws && selected[0].kind==="aws")) setPicked({id,kind:selected[0].kind,fingerprint:fingerprint(selected[0]),outdated:false});
  };
  const focusTarget=()=>targetField.current?.querySelector<HTMLButtonElement>('button[role="combobox"]')?.focus();
  const focusMode=()=>{
    const d=modeArea.current?.querySelector("details");
    if(!d) return; d.open=true; d.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
  };
  return <>
    <div hidden={open}>
      <Button ref={trigger} variant="quiet" icon={<Plus size={15} aria-hidden="true"/>} aria-expanded={open} aria-controls={panelId}
        disabled={!!createGate} disabledReason={createGate} onClick={()=>{setOpen(true);onOpenChange?.(true);}}>New environment</Button>
    </div>
    <div id={panelId} hidden={!open} data-environment-create="">
      {open && <Card title="New environment" subtitle="Creates an environment record in this project. No cloud resources are created.">
        <form aria-label="New environment settings" onKeyDown={e=>{
          if(e.key==="Escape" && !e.defaultPrevented && !(e.target as HTMLElement).closest('[role="combobox"][aria-expanded="true"]')){e.preventDefault();cancel();}
        }} onSubmit={e=>{
          e.preventDefault(); if(blocked || !picked || !current?.selectable) return;
          onSubmit({name:cleanName,class:klass,...(picked.id===LOCAL_REHEARSAL_TARGET ? {} : {connectionId:picked.id}),...(mode ? {managementMode:mode} : {})});
        }}>
          <div className="grid items-start gap-x-4 gap-y-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,.78fr)_minmax(0,1.8fr)]">
            <Field label="Name" required error={touched && !cleanName ? "Enter an environment name." : undefined} help="Review shows the saved name.">
              <Input ref={nameInput} required autoComplete="off" value={name} onChange={e=>setName(e.target.value)} onBlur={()=>setTouched(true)} placeholder="staging-2"/>
            </Field>
            <Field label="Environment type" help={klass==="production" ? "Production defaults to extra approval." : undefined}>
              <Select value={klass} onChange={e=>setKlass(e.target.value as EnvironmentClass)}
                options={[{value:"sandbox",label:"Sandbox"},{value:"staging",label:"Staging"},{value:"production",label:"Production"}]}/>
            </Field>
            <div ref={targetField} className="min-w-0">
              <Field label="Deploy target" required error={targetIssue} help={checkingAws && (!picked || pendingPick) ? "Reading saved AWS account details…" : picked && !stale && current?.kind==="sandbox" ? "Local rehearsal, not hosted compute." : undefined}>
                <Select required commitOnTab={false} value={stale ? OUTDATED : pendingPick ? "!reading-target" : picked?.id ?? ""} placeholder="Choose a target" onChange={e=>pick(e.target.value)}
                  options={[...(stale ? [{value:OUTDATED,label:current?.selectable ? "Select target again" : "Connection unavailable",disabled:true}] : []),...(pendingPick ? [{value:"!reading-target",label:"Reading saved AWS account",disabled:true}] : []),...shownTargets.map(t=>({value:t.id,
                    label:t.selectable ? optionText(t) : ["Unavailable",optionText(t),t.reason].filter(Boolean).join(" · "),disabled:!t.selectable}))]}/>
              </Field>
              {showRepair && (repairHref ? <Link href={repairHref} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-8 items-center gap-1 rounded-ctl text-xs font-medium text-signal-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                Manage workspace accounts<span className="sr-only"> (opens in a new tab)</span><ExternalLink size={12} aria-hidden="true"/>
              </Link> : (!available || lacksCloudChoice) ? <p className="mt-2 text-xs leading-relaxed text-ink-mute">Ask a workspace admin to make a target available.</p> : null)}
            </div>
          </div>
          <div ref={modeArea} className="mt-5">
            <SettingsDisclosure title="Deployment mode" value={modeInvalid ? "Update mode" : mode ? MANAGEMENT_MODES[mode].short : "Decide later"}>
              <NewEnvironmentMode value={mode} onChange={setMode} options={options}/>
            </SettingsDisclosure>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button type="submit" disabled={!!blocked} disabledReason={blocked}>Review environment</Button>
            <Button type="button" variant="ghost" onClick={cancel}>Cancel</Button>
            {stale && available && <Button variant="link" size="sm" type="button" onClick={focusTarget}>Choose a valid target</Button>}
            {modeInvalid && <Button variant="link" size="sm" type="button" onClick={focusMode}>Review unavailable mode</Button>}
          </div>
        </form>
      </Card>}
    </div>
  </>;
}

"use client";
import { useState } from "react";
import { useProjectData } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { bindingAliasSupport, bindingUrlKey, validBindingAlias } from "@/lib/domain/binding-alias";
import type { Binding } from "@/lib/domain/types";
import { bindingAliasCollision } from "@/lib/domain/graph";
import { Group, Row, Stage } from "../service/panel-parts";

export function BindingAliasEditor({ binding, canEdit }: { binding: Binding; canEdit: boolean }) {
  const project = useProjectData();
  const connection = useShellOptional()?.boot?.connections.find(c=>c.id===project.selectedEnv?.connectionId);
  const manifest = project.project.workingManifest;
  const [draft, setDraft] = useState(binding.envAlias ?? "");
  const canonical = bindingUrlKey(manifest, binding);
  if (!canonical || !manifest.services.some(s=>s.id===binding.from)) return null;
  const alias = draft.trim() === canonical ? "" : draft.trim();
  const isChanged = alias !== (binding.envAlias ?? "");
  const provider = connection?.provider ?? project.selectedEnv?.target?.provider;
  const support = bindingAliasSupport(manifest, binding, provider, connection?.provider==="aws"&&!connection.platformConnectionId);
  const key = alias || canonical;
  const reason = !canEdit ? "Developer access required."
    : alias && support ? support
    : alias && !validBindingAlias(alias) ? "Use uppercase letters, digits and underscores, starting with a letter. Runtime control names are reserved."
    : bindingAliasCollision(manifest, binding, key);
  return <Group title="Environment key">
    <Row name="Generated URL key"><code>{canonical}</code></Row>
    <Row name="Draft alias"><code>{binding.envAlias??"None"}</code></Row>
    {support&&<p className="text-sm text-ink-mute">{support}</p>}
    {provider==="sandbox"&&<p className="text-xs text-ink-mute">Sandbox stores this as a draft only. No container runs or receives a credential in Sandbox.</p>}
    {(!support||binding.envAlias)&&<>
      <Field label="URL alias" help="Optional. Leave blank to restore the generated name. This edits the project draft, and may require changes to applications reading the old name.">
        <Input mono value={draft} maxLength={128} placeholder="DATABASE_URL" disabled={!canEdit} onChange={e=>setDraft(e.target.value)}/>
      </Field>
      <Stage action="system.setBindingEnvAlias" input={{bindingId:binding.id,injected:canonical,alias:alias||null}}
        label="Review alias" disabled={!isChanged||!!reason} reason={reason??"Enter a new alias first."}/>
    </>}
  </Group>;
}

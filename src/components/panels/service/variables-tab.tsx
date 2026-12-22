"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Braces, FolderOpen, Link as LinkIcon, Shield } from "lucide-react";
import { ConfigScope } from "./config-scope";
import { EnvPanel } from "@/components/inspector/env-panel";
import { PanelBody, PanelFooter } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { bindingFacts } from "@/lib/view";
import { isManifestConfigKey, manifestScopeLabel } from "@/lib/view/service-config-comparison";
import { previewEnvKeys, type EnvFilePreview } from "@/lib/view/service-env-preview";
import { DoneFooter, Group, NavRow } from "./panel-parts";
import type { ServiceNodeContext } from "./use-service-node";
import type { Service } from "@/lib/domain/types";

function LocalFileKeys() {
  const picker = useRef<HTMLInputElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const ticket = useRef(0), helpId = useId();
  const [page, setPage] = useState(0);
  const pageSize = 12;
  const [preview, setPreview] = useState<EnvFilePreview | null>(null), [error, setError] = useState(""), [reading, setReading] = useState(false);
  useEffect(() => () => { ticket.current++; }, []);

  async function read(file?: File) {
    if (!file) return;
    const token = ++ticket.current;
    setPreview(null); setPage(0); setError(""); setReading(false);
    if (file.size > 65536) { setError("Choose a file of 64 KiB or less."); return; }
    setReading(true);
    try {
      const names = previewEnvKeys(await file.text());
      if (token === ticket.current) setPreview(names);
    } catch {
      if (token === ticket.current) setError("This file couldn’t be read. Choose it again.");
    } finally {
      if (token === ticket.current) setReading(false);
    }
  }
  return <section aria-label="Local file preview" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Button ref={trigger} type="button" variant="ghost" size="sm" aria-describedby={helpId} icon={<FolderOpen size={14} aria-hidden/>} onClick={() => picker.current?.click()}>Inspect local .env keys</Button>
      <p id={helpId} className="text-xs text-ink-mute">Keys only. This file stays in your browser.</p>
      <input hidden ref={picker} type="file" aria-label="Choose a local .env file" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; void read(f); }}/>
    </div>
    {reading && <p role="status" className="text-xs text-ink-mute">Reading key names…</p>}
    {error && <p role="alert" className="text-sm text-err">{error}</p>}
    {preview && <div className="space-y-2 rounded-card border border-line px-3 py-2">
      <p role="status" className="text-xs text-ink-mute">{preview.keys.length ? `${preview.keys.length} ${preview.keys.length === 1 ? "key" : "keys"} found.` : "No key names found."} Nothing was imported.</p>
      {preview.keys.length > 0 && <ul aria-label="Local file key names" className="flex flex-wrap gap-2">{preview.keys.slice(page * pageSize, (page + 1) * pageSize).map(key => <li key={key} className="max-w-full break-all rounded-ctl bg-inset px-1.5 font-mono text-xs text-ink">{key}</li>)}</ul>}
      {preview.keys.length > pageSize && <nav aria-label="Local preview pages" className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(n => n - 1)}>Previous</Button>
        <span aria-live="polite" className="text-xs text-ink-mute">Page {page + 1} of {Math.ceil(preview.keys.length / pageSize)}</span>
        <Button size="sm" variant="ghost" disabled={(page + 1) * pageSize >= preview.keys.length} onClick={() => setPage(n => n + 1)}>Next</Button>
      </nav>}
      {(preview.unrecognised > 0 || preview.duplicates > 0) && <p className="text-xs text-ink-mute">{[preview.duplicates > 0 && `${preview.duplicates} duplicate ${preview.duplicates === 1 ? "name" : "names"}`, preview.unrecognised > 0 && `${preview.unrecognised} unrecognized ${preview.unrecognised === 1 ? "line" : "lines"}`].filter(Boolean).join(" · ")}</p>}
      <Button size="sm" onClick={() => { ticket.current++; setPreview(null); trigger.current?.focus(); }}>Dismiss preview</Button>
    </div>}
  </section>;
}

function ScopedVariables({ctx, service, close}: {ctx: ServiceNodeContext; service: Service; close: ()=>void}) {
  const route = usePanelRoute();
  const [segment, setSegment] = useState<"variables" | "secrets">("variables");
  const canEdit = ctx.canEdit && Boolean(ctx.project.project.workspaceId);
  const links = ctx.manifest.bindings.filter(b => b.from === service.id).map(b => bindingFacts(ctx.manifest, b.id))
    .filter((b): b is NonNullable<typeof b> => b !== null && b.envKeys.length > 0);
  const comparison = ctx.configBaseline?.state === "ready" ? ctx.configBaseline.comparison : undefined;
  const changeByKey = new Map<string, "added" | "changed">();
  if (comparison?.kind === "compared") for (const row of comparison.changes) {
    if (row.operation !== "removed") changeByKey.set(row.key, row.operation);
  }
  return <><PanelBody className="space-y-4 pt-4">
    <ConfigScope ctx={ctx} service={service}/>
    <SegmentedControl block appearance="raised" label="Variable type" value={segment} onChange={setSegment} options={[
      {value: "variables", label: <span className="flex items-center gap-2"><Braces size={15} aria-hidden/>Variables</span>},
      {value: "secrets", label: <span className="flex items-center gap-2"><Shield size={15} aria-hidden/>Secrets</span>},
    ]}/>
    {ctx.readOnlyReason && <p className="text-xs text-ink-mute">{ctx.readOnlyReason}</p>}
    <EnvPanel key={segment} service={service} segment={segment} workspaceId={ctx.project.project.workspaceId} canEdit={canEdit}
      bindingKeys={links.flatMap(b => b.envKeys.filter(isManifestConfigKey))} changeByKey={changeByKey}
      localFilePreview={segment === "variables" ? <LocalFileKeys/> : undefined}/>
    {segment === "variables" && links.length > 0 && <Group title="From connections">
      <p className="text-xs text-ink-mute">These keys come from connections, not the entries compared above.</p>
      {links.map(b => <NavRow key={b.id} onClick={() => route.open("connection", {service: service.id, binding: b.id})}><LinkIcon size={14} aria-hidden/>
        <span><strong className="text-sm">{manifestScopeLabel(b.to.name, "Connected resource")}</strong>
        <span className="block break-all font-mono text-xs text-ink-mute">{b.envKeys.filter(isManifestConfigKey).join(", ") || "Key names not shown"}</span></span>
      </NavRow>)}
    </Group>}
  </PanelBody><DoneFooter service={service.id} close={close} label="Close panel"/></>;
}

export function VariablesTab({ctx, close}: {ctx: ServiceNodeContext; close: ()=>void}) {
  if (ctx.target.type !== "service") return null;
  if (ctx.configBaseline?.accessUnavailable) {
    return <><PanelBody><p role="status" className="text-sm text-ink-mute">Variables aren’t available in this scope.</p></PanelBody>
      <PanelFooter primary={<Button onClick={close}>Close panel</Button>}/></>;
  }
  // A local file preview, typed edit or secret operation must not follow the user to another scope.
  const scope = JSON.stringify([ctx.configScopeKey, ctx.project.project.workspaceId, ctx.project.project.id, ctx.env?.id ?? null, ctx.env?.deployedRevisionId ?? null, ctx.target.service.id, ctx.canEdit]);
  return <ScopedVariables key={scope} ctx={ctx} service={ctx.target.service} close={close}/>;
}

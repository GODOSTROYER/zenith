"use client";
import { v1View } from "@/lib/resources/upgrade";
/** One connection, opened on its own from the map or from a node's list. */
import { useState } from "react";
import { ArrowRight, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useProjectData } from "@/components/shell/project-context";
import { PlanFirst } from "./plan-first";
import { Facts } from "./editor-parts";
import { nodeLabel } from "./logic";
import { bindingEnv } from "@/lib/domain/graph";
import type { Binding } from "@/lib/domain/types";

const CAPABILITY_OPTIONS = [
  { value: "sql", label: "sql — relational database" },
  { value: "cache", label: "cache — key/value cache" },
  { value: "blob", label: "blob — object storage" },
  { value: "queue_publish", label: "queue_publish — sends work" },
  { value: "queue_consume", label: "queue_consume — takes work" },
  { value: "smtp", label: "smtp — transactional email" },
  { value: "http", label: "http — request/response" },
];

export interface BindingEditorProps {
  binding: Binding;
}

/** A connection, edited in place so its note and alias remain on the same binding. */
export function BindingEditor({ binding }: BindingEditorProps) {
  const { project } = useProjectData();
  const m = v1View(project.workingManifest);
  const [editing, setEditing] = useState(false);
  const [capability, setCapability] = useState<string>(binding.capability);
  const [note, setNote] = useState(binding.note ?? "");

  const injected = bindingEnv(m, binding);
  const changed = capability !== binding.capability || note !== (binding.note ?? "");

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-card border border-line bg-bg1 px-3 py-2.5 text-[13px] text-ink">
        <span className="truncate">{nodeLabel(m, binding.from)}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
        <span className="truncate">{nodeLabel(m, binding.to)}</span>
        <Chip className="ml-auto">{binding.capability}</Chip>
      </div>

      <Facts
        rows={[
          ["Capability", binding.capability],
          ["Note", binding.note ?? "—"],
          [
            "Injects",
            injected.length ? (
              <span className="font-mono">{injected.map((e) => e.key).join(", ")}</span>
            ) : (
              "nothing"
            ),
          ],
        ]}
      />

      {editing ? (
        <div className="space-y-3 rounded-card border border-line p-3">
          <p className="text-[12.5px] text-ink-mute">
            The connection stays on the same edge. A draft edit does not change the running workload.
            {binding.envAlias ? " Clear its URL alias before changing the capability." : ""}
          </p>
          <Field label="Capability" help="Decides which environment variables get injected.">
            <Select
              options={CAPABILITY_OPTIONS}
              disabled={!!binding.envAlias}
              value={capability}
              onChange={(e) => setCapability(e.target.value)}
            />
          </Field>
          <Field label="Note" help="Why this connection exists. Shown on the map and in the diff.">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <PlanFirst
            actionId="system.bind"
            input={{ from: binding.from, to: binding.to, capability, note: note.trim() }}
            label="Review connection change"
            disabled={!changed}
            disabledReason="Change the capability or the note first."
            onDone={() => setEditing(false)}
            onCancel={() => {
              setCapability(binding.capability);
              setNote(binding.note ?? "");
              setEditing(false);
            }}
          />
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="quiet"
            icon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => setEditing(true)}
          >
            Change capability or note
          </Button>
        </div>
      )}

      {!editing && (
        <div className="space-y-2 border-t border-line pt-4">
          <p className="text-[13px] text-ink-mute">
            {nodeLabel(m, binding.from)} loses its {binding.capability} configuration for{" "}
            {nodeLabel(m, binding.to)}. Nothing changes in a running environment until you deploy.
          </p>
          <PlanFirst
            actionId="system.unbind"
            input={{ bindingId: binding.id }}
            label="Disconnect"
            variant="danger"
          />
        </div>
      )}
    </div>
  );
}

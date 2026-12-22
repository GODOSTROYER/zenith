"use client";
/**
 * Create an environment. Collapsed to a single button until it is wanted, and
 * it only reports the choice — the section previews and creates.
 */
import { useState } from "react";
import { Plus } from "lucide-react";
import type { Role } from "@/lib/actions/core";
import type { CloudConnection, EnvironmentClass, ManagementMode } from "@/lib/domain/types";
import { ManagementModeSelector } from "@/components/deploy/management-mode-selector";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useGate } from "../access";
import { unusableReason, type ProviderInfo } from "../shared";

export function NewEnvironmentForm({
  connections,
  providerById,
  role,
  onSubmit,
}: {
  connections: CloudConnection[];
  providerById: Map<string, ProviderInfo>;
  role: Role | null | undefined;
  onSubmit: (input: { name: string; class: EnvironmentClass; connectionId?: string; managementMode?: ManagementMode }) => void;
}) {
  const gate = useGate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [klass, setKlass] = useState<EnvironmentClass>("staging");
  const usable = connections.filter((c) => !unusableReason(c, providerById));
  const [connectionId, setConnectionId] = useState(usable[0]?.id ?? "");
  const [mode, setMode] = useState<ManagementMode>();
  const createGate = gate(role, "env.create");

  const selected = connections.find(c => c.id === connectionId);
  const selectionIssue = !connectionId ? undefined : selected
    ? unusableReason(selected, providerById)
    : "This connection is no longer in the workspace. Choose another connection.";
  const blocked = createGate ?? selectionIssue ?? (!name.trim() ? "Give the environment a name." : undefined);

  if (!open)
    return (
      <Button
        variant="quiet"
        icon={<Plus className="h-3.5 w-3.5" />}
        disabled={!!createGate}
        disabledReason={createGate}
        onClick={() => setOpen(true)}
      >
        New environment
      </Button>
    );

  return (
    <Card title="New environment" subtitle="Creating one costs nothing until you deploy to it.">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Name" help="lowercase, dashes">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="staging-2" />
        </Field>
        <Field label="Class" help="Production defaults to requiring approval.">
          <Select
            value={klass}
            onChange={(e) => setKlass(e.target.value as EnvironmentClass)}
            options={[
              { value: "sandbox", label: "sandbox" },
              { value: "staging", label: "staging" },
              { value: "production", label: "production" },
            ]}
          />
        </Field>
        <Field
          label="Connection"
          error={selectionIssue}
          help={
            usable.length === connections.length
              ? "Leave it blank to use the built-in sandbox."
              : `Leave it blank to use the built-in sandbox. ${connections.length - usable.length} connection(s) are listed but not selectable — each option says why.`
          }
        >
          <Select
            value={connectionId}
            onChange={(e) => setConnectionId(e.target.value)}
            options={[
              { value: "", label: "Sandbox (default)" },
              ...(connectionId && !selected ? [{ value: connectionId, label: "Previously selected connection (unavailable)", disabled: true }] : []),
              ...connections.map((c) => {
                const why = unusableReason(c, providerById);
                return {
                  value: c.id,
                  label: why ? `${c.label} · ${c.provider} — ${why}` : `${c.label} · ${c.provider}`,
                  disabled: !!why,
                };
              }),
            ]}
          />
        </Field>
      </div>
      <fieldset className="mt-5 min-w-0">
        <legend className="text-[13px] font-medium text-ink">How Zenith runs it</legend>
        <p className="mb-3 mt-1 text-[12px] text-ink-faint">
          Optional now; you can choose or change it later on the environment&apos;s Deploys page. It decides the deploy path, not the cost of creating the environment.
        </p>
        <ManagementModeSelector idPrefix="new-env-mode" label="How Zenith runs the new environment" value={mode} onSelect={setMode} />
      </fieldset>
      <div className="mt-4 flex gap-2">
        <Button
          disabled={!!blocked}
          disabledReason={blocked}
          onClick={() =>
            !blocked && onSubmit({
              name: name.trim(),
              class: klass,
              connectionId: connectionId || undefined,
              ...(mode ? { managementMode: mode } : {}),
            })
          }
        >
          Preview and create
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

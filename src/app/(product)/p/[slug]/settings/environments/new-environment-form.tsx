"use client";
/**
 * Create an environment. Collapsed to a single button until it is wanted, and
 * it only reports the choice — the section previews and creates.
 */
import { useState } from "react";
import { Layers3, Plus } from "lucide-react";
import type { Role } from "@/lib/actions/core";
import type { CloudConnection, EnvironmentClass, ManagementMode } from "@/lib/domain/types";
import { ManagementModeSelector } from "@/components/deploy/management-mode-selector";
import { SettingsDisclosure } from "@/components/ui/settings-disclosure";
import { MANAGEMENT_MODES } from "@/lib/domain/management-modes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useGate } from "../access";
import { connectionChoiceLabel, unusableReason, type ProviderInfo } from "../shared";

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
    <Card className="rounded-panel" title={<span className="flex items-center gap-2"><Layers3 size={17} aria-hidden className="text-signal-text"/>New environment</span>} subtitle="No resources are created until you deploy.">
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
              ? "Defaults to the local sandbox."
              : "Unavailable connections cannot be selected."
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
                  label: connectionChoiceLabel(c, providerById),
                  disabled: !!why,
                };
              }),
            ]}
          />
        </Field>
      </div>
      <div className="mt-5"><SettingsDisclosure title="Deployment mode" value={mode ? MANAGEMENT_MODES[mode].short : "Choose later"}>
        <p className="mb-3 text-xs text-ink-mute">Optional. You can also choose a mode on the Deploys page.</p>
        <ManagementModeSelector idPrefix="new-env-mode" label="How Zenith runs the new environment" value={mode} onSelect={setMode}/>
      </SettingsDisclosure></div>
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

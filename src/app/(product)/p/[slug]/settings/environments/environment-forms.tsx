"use client";
/**
 * The three forms a card opens inline — rename/move region, clone, and change
 * connection — and the frame they share. Each one only reports what the
 * operator chose; the section turns that into a plan-first confirm.
 */
import { ArrowLeftRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { CloudConnection, Environment } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { connectionChoiceLabel, unusableReason, type ProviderInfo } from "../shared";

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

export function MoveForm({
  env,
  connections,
  providerById,
  onCancel,
  onSubmit,
}: {
  env: Environment;
  connections: CloudConnection[];
  providerById: Map<string, ProviderInfo>;
  onCancel: () => void;
  onSubmit: (connection: CloudConnection) => void;
}) {
  const others = connections.filter((c) => c.id !== env.connectionId);
  const [id, setId] = useState("");
  const picked = others.find((c) => c.id === id);
  const why = picked ? unusableReason(picked, providerById) : undefined;

  return (
    <InlineForm
      label="Preview a deploy target change"
      preview={() => { if (picked && !why) onSubmit(picked); }}
      onCancel={onCancel}
      submit={
        <Button
          disabled={!picked || !!why}
          disabledReason={
            why ?? (others.length
              ? "Pick an available connection."
              : "There is no other connection in this workspace. Open Connections first.")
          }
          type="submit"
        >
          Preview target change
        </Button>
      }
    >
      <Field
        label={<span className="inline-flex items-center gap-2"><ArrowLeftRight size={15} aria-hidden/>Connection</span>}
        help="The next deploy uses this account. Running resources stay put."
        error={why ? `Unavailable: ${why}.` : id && !picked ? "The selected account is gone. Choose another." : undefined}
      >
        <Select
          value={id}
          onChange={(e) => setId(e.target.value)}
          placeholder={others.length ? "Pick a connection" : "No other connection"}
          options={[
            ...(id && !picked ? [{ value: id, label: "Previously selected connection (unavailable)", disabled: true }] : []),
            ...others.map((c) => {
            const reason = unusableReason(c, providerById);
            return {
              value: c.id,
              disabled: !!reason,
              label: connectionChoiceLabel(c, providerById),
            };
          })]}
        />
      </Field>
    </InlineForm>
  );
}

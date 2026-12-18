"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { api, ApiError } from "@/lib/client/api";
import { sourceError } from "@/components/sources/repository-picker";
import { githubBuildServices, type GithubBuildPreview } from "@/lib/view/github-build-draft";
import type { AnyManifest } from "@/lib/domain/types";

const PATH = "/api/platform/v1/github/build-draft";
type Review = Extract<GithubBuildPreview, { pinned: unknown }>;

/** A deliberate draft edit. No access grants, builds, or deployments are started here. */
export function GithubBuildSource({ workspaceId, projectId, repository, manifest, onStaged }: {
  workspaceId: string;
  projectId: string;
  repository: string;
  manifest: AnyManifest;
  onStaged: () => void;
}) {
  const services = githubBuildServices(manifest, repository);
  const [selection, setSelection] = useState("");
  const serviceId = services.some(s => s.id === selection) ? selection : services.length === 1 ? services[0].id : "";
  const [preview, setPreview] = useState<GithubBuildPreview>();
  const [busy, setBusy] = useState<"check" | "stage">();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const submit = async (plan?: Review) => {
    if (!serviceId || active.current || (plan && plan.serviceId !== serviceId)) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(plan ? "stage" : "check");
    setError(undefined); setNotice(undefined);
    if (!plan) setPreview(undefined);
    const init = { credentials: "same-origin" as const, headers: { "x-zenith-workspace": workspaceId }, signal: controller.signal };
    try {
      if (plan) {
        const result = await api<{ status: "staged"; message: string }>(PATH, {
          ...init, method: "POST", body: JSON.stringify({ projectId, serviceId, draftDigest: plan.draftDigest, reviewDigest: plan.reviewDigest }),
        });
        if (controller.signal.aborted) return;
        if (result.status !== "staged") throw new Error("Source staging not confirmed");
        setPreview(undefined);
        onStaged();
        setNotice("The inspected source is in the draft. No build or deployment started.");
      } else {
        const query = new URLSearchParams({ projectId, serviceId });
        const result = await api<GithubBuildPreview>(`${PATH}?${query}`, init);
        if (!controller.signal.aborted) setPreview(result);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setPreview(undefined);
        setError(err instanceof ApiError && err.status === 409 ? err.message : sourceError(err));
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  };

  const shown = preview?.kind === "blocked" || preview?.serviceId === serviceId ? preview : undefined;
  return <Card title="Build source" subtitle="Check the tracked ref and choose the exact commit to stage for this service.">
    <div className="space-y-4">
      {services.length > 0 ? <div className="max-w-md space-y-3">
        <Field label="Draft web service">
          <Select value={serviceId} placeholder="Choose a service" options={services.map(s => ({ value: s.id, label: s.name }))}
            disabled={!!busy} onChange={event => { setSelection(event.target.value); setPreview(undefined); setError(undefined); setNotice(undefined); }} />
        </Field>
        <Button disabled={!serviceId || busy === "stage"} disabledReason={!serviceId ? "Choose a draft web service first." : "Staging the reviewed source."}
          size="sm" busy={busy === "check"} onClick={() => void submit()}>Check tracked commit</Button>
      </div> : <p className="text-[13px] text-ink-mute">Add a draft web service from this repository first.</p>}
      <div aria-live="polite" className="space-y-3">
        {error && <Callout tone="err">{error}</Callout>}
        {notice && <Callout tone="ok">{notice}</Callout>}
        {shown?.kind === "blocked" && <Callout tone="warn">{shown.reason}</Callout>}
        {shown && shown.kind !== "blocked" && <section aria-label="Checked build source" className="space-y-3 rounded-ctl border border-line p-4">
          <p className="text-sm font-semibold text-ink">{shown.kind === "current" ? "This exact source is already in your draft" : "Review the inspected source"}</p>
          <dl className="grid gap-2 text-[13px] sm:grid-cols-[auto_1fr]">
            <dt className="text-ink-mute">Tracked ref</dt><dd className="[overflow-wrap:anywhere]"><code>{shown.trackedRef}</code></dd>
            <dt className="text-ink-mute">Draft ref now</dt><dd className="[overflow-wrap:anywhere]"><code>{shown.before.ref}</code></dd>
            <dt className="text-ink-mute">Inspected commit</dt><dd className="[overflow-wrap:anywhere]"><code>{shown.pinned.ref}</code></dd>
            <dt className="text-ink-mute">Dockerfile</dt><dd className="[overflow-wrap:anywhere]"><code>{shown.pinned.dockerfile}</code></dd>
            <dt className="text-ink-mute">Build context</dt><dd className="[overflow-wrap:anywhere]"><code>{shown.pinned.contextDir || "."}</code></dd>
            <dt className="text-ink-mute">Context SHA-256</dt><dd className="[overflow-wrap:anywhere]"><code>{shown.pinned.contextDigest}</code></dd>
          </dl>
          {shown.kind === "review" && <Button variant="primary" size="sm" busy={busy === "stage"} onClick={() => void submit(shown)}>Stage this commit</Button>}
        </section>}
      </div>
      <p className="text-[13px] text-ink-mute">Checking is static. Staging updates only this service’s draft source. It does not schedule, build, or deploy anything.</p>
    </div>
  </Card>;
}

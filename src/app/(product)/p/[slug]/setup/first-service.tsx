"use client";
/**
 * 04 First service — "Add your first service".
 *
 * Four ways in; existing external dependencies go to scoped planning:
 *   - Import from GitHub → 33 Connect GitHub (`setup/github`), admin only
 *   - Add PostgreSQL     → `system.addResource {kind: postgres, ownership: managed}` → 04b
 *   - Use a Docker image → `system.addService {name, image}` → 04b
 *   - Supabase           → external connection planning after an app service exists; no credential form here
 * Every edit lands in the draft (`project.workingManifest`); nothing deploys
 * until 04b.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FocusedFlow } from "@/components/flow/focused-flow";
import { ServiceMark, StarterStackIllustration } from "@/components/marks";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useRefreshAfterAction } from "@/components/screens/use-run-action";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ChoiceList, ChoiceListItem } from "@/components/ui/choice-list";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToasts } from "@/components/ui/toast";
import { eligibleExternalServices, planId } from "@/lib/view/scoped-external-plan";
import { runInline, shortHash } from "@/lib/client/setup-first-service";
import {
  firstServiceOptions,
  isPlausibleImage,
  serviceNameFromImage,
  type FirstServiceOptionId,
} from "@/lib/view/setup-first-service";
import { LinkButton } from "./_parts/link-button";

type FormId = Exclude<FirstServiceOptionId, "github">;
type Failure = { message: string; fix?: string };

export function FirstService() {
  const { data, env, projectId } = useSelectedEnv();
  const { boot } = useShell();
  const href = useProjectHref();
  // The blank canvas's tiles link here with the choice already made.
  const search = useSearchParams();
  const asked = search.get("add");
  const [open, setOpen] = useState<FormId | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) formRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);

  const options = firstServiceOptions(boot?.role);
  const askedId = options.find((o) => o.id === asked && o.id !== "github" && !o.disabled)?.id as FormId | undefined;
  useEffect(() => {
    if (askedId) setOpen(askedId);
  }, [askedId]);
  const pending = env ? (data.changesets[env.id]?.items.length ?? 0) : 0;
  const hasAppService = eligibleExternalServices(data.project.workingManifest?.services).length > 0;
  const canPlanExternal = boot?.awsPrivateBeta === true && boot?.auth?.configured === true && boot.role === "admin"
    && [boot.workspace.id, boot.user?.id, projectId, env?.id].every(value=>planId.safeParse(value).success)
    && boot.workspace.id === data.project.workspaceId && !!env && env.projectId === projectId
    && search.getAll("env").length <= 1 && (!search.has("env") || search.get("env") === env.id)
    && data.environments.filter((item) => item.id === env.id && item.projectId === projectId).length === 1;

  return (
    <FocusedFlow
      ground="plain"
      back={{ href: "/overview", label: "Projects" }}
      illustration={<StarterStackIllustration size="lg" ground={false} />}
      title="Add your first service"
      subtitle="Choose what you want to run or connect."
    >
      <div data-tour="first-service-options"><ChoiceList label="Ways to add a service">
        {options.map((o) => (
          <ChoiceListItem
            key={o.id}
            title={o.title}
            description={o.description}
            mark={<ServiceMark kind={o.mark} size={24} />}
            disabled={o.disabled}
            disabledReason={o.disabledReason}
            trailing={open === o.id ? "Selected" : undefined}
            {...(o.id === "github"
              ? { href: href("setup/github") }
              : { onClick: () => setOpen((cur) => (cur === o.id ? null : (o.id as FormId))) })}
          />
        ))}
      </ChoiceList></div>

      <div ref={formRef} className="scroll-mt-6">
        {open === "postgres" && <PostgresForm projectId={projectId} onCancel={() => setOpen(null)} />}
        {open === "docker" && <DockerForm projectId={projectId} onCancel={() => setOpen(null)} />}
        {open === "supabase" && <SupabasePlan canPlan={canPlanExternal} hasAppService={hasAppService} planHref={env ? `${href("settings", { env: env.id })}#connections` : undefined} onCancel={() => setOpen(null)} />}
      </div>

      {pending > 0 && env && (
        <p className="mt-6 text-center text-[13px] text-ink-mute">
          The draft already has {pending} {pending === 1 ? "change" : "changes"} for {env.name}.{" "}
          <LinkButton href={href("setup/review")} variant="link" className="!text-[13px]">
            Review draft
          </LinkButton>
        </p>
      )}
    </FocusedFlow>
  );
}

/* ---------------------------------- forms ---------------------------------- */

function FormCard({
  title,
  description,
  mark,
  onSubmit,
  children,
}: {
  title: string;
  description: ReactNode;
  mark: ReactNode;
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <form
      onSubmit={onSubmit}
      aria-label={title}
      className="mt-4 rounded-card border border-line bg-bg2 p-5 shadow-card sm:p-6"
    >
      <div className="mb-4 flex items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 inline-flex shrink-0">
          {mark}
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-ink-mute">{description}</p>
        </div>
      </div>
      <div className="space-y-4">{children}</div>
    </form>
  );
}

function FormActions({
  onCancel,
  submitLabel,
  busy,
  disabled,
  disabledReason,
}: {
  onCancel: () => void;
  submitLabel: string;
  busy?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
      <Button variant="ghost" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      <Button type="submit" variant="primary" busy={busy} disabled={disabled} disabledReason={disabledReason}>
        {submitLabel}
      </Button>
    </div>
  );
}

function FailureNote({ failure }: { failure: Failure }) {
  return (
    <Callout tone="err" compact>
      <p className="text-ink">{failure.message}</p>
      {failure.fix && <p className="mt-1 text-ink-mute">{failure.fix}</p>}
    </Callout>
  );
}

/** Runs a draft edit, then opens 04b for the selected environment. */
function useAddToDraft(projectId: string) {
  const router = useRouter();
  const href = useProjectHref();
  const refresh = useRefreshAfterAction();
  const toasts = useToasts();
  const { data } = useSelectedEnv();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();

  const add = async (actionId: "system.addResource" | "system.addService", input: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await runInline<{ resourceId?: string; serviceId?: string }>(actionId, {
      input,
      scope: { projectId },
      // Same edit on the same working copy is one intent: a double submit replays.
      idempotencyKey: `first-service-${shortHash(`${actionId}|${JSON.stringify(input)}|${data.manifestHash}`)}`,
    });
    if (!outcome.ok) {
      setFailure(outcome);
      setBusy(false);
      return;
    }
    toasts.push({ kind: "ok", title: outcome.summary });
    refresh();
    const added = outcome.data.serviceId ?? outcome.data.resourceId;
    router.push(href("setup/review", { added }));
  };
  return { add, busy, failure };
}

function PostgresForm({ projectId, onCancel }: { projectId: string; onCancel: () => void }) {
  const [name, setName] = useState("postgres");
  const { add, busy, failure } = useAddToDraft(projectId);
  return (
    <FormCard
      title="Add PostgreSQL"
      description="Record the database this project needs. This step does not provision a database or connect an existing one."
      mark={<ServiceMark kind="postgres" size={24} />}
      onSubmit={(e) => {
        e.preventDefault();
        void add("system.addResource", { name: name.trim(), kind: "postgres", ownership: "managed" });
      }}
    >
      <Field label="Name" help="Lowercase letters, digits and dashes.">
        <Input value={name} mono autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
      {failure && <FailureNote failure={failure} />}
      <FormActions
        onCancel={onCancel}
        submitLabel="Add to draft"
        busy={busy}
        disabled={!name.trim()}
        disabledReason="Give the database a name first."
      />
    </FormCard>
  );
}

function DockerForm({ projectId, onCancel }: { projectId: string; onCancel: () => void }) {
  const [image, setImage] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [port, setPort] = useState("");
  const { add, busy, failure } = useAddToDraft(projectId);
  const effectiveName = nameTouched ? name : serviceNameFromImage(image);
  const imageOk = isPlausibleImage(image);
  const portNum = port.trim() ? Number(port) : undefined;
  const portOk = portNum === undefined || (Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535);
  const reason = !imageOk
    ? "Enter an image reference, like nginx:1.27 or ghcr.io/acme/api:1.4."
    : !effectiveName.trim()
      ? "Give the service a name first."
      : !portOk
        ? "The port is a number from 1 to 65535."
        : undefined;
  return (
    <FormCard
      title="Use a Docker image"
      description="Runs an existing container image as a web service. It is added to the draft; nothing runs until you deploy."
      mark={<ServiceMark kind="docker" size={24} />}
      onSubmit={(e) => {
        e.preventDefault();
        if (reason) return;
        void add("system.addService", {
          name: effectiveName.trim(),
          image: image.trim(),
          kind: "web",
          ...(portNum !== undefined ? { port: portNum } : {}),
        });
      }}
    >
      <Field label="Image" required help="The image Zenith pulls when this service deploys.">
        <Input
          value={image}
          mono
          autoFocus
          placeholder="ghcr.io/acme/api:1.4.0"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setImage(e.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
        <Field label="Service name" help="Taken from the image until you change it.">
          <Input
            value={effectiveName}
            mono
            placeholder="api"
            onChange={(e) => {
              setNameTouched(true);
              setName(e.target.value);
            }}
          />
        </Field>
        <Field label="Port" help="Default 3000.">
          <Input value={port} inputMode="numeric" placeholder="3000" onChange={(e) => setPort(e.target.value)} />
        </Field>
      </div>
      {failure && <FailureNote failure={failure} />}
      <FormActions
        onCancel={onCancel}
        submitLabel="Add to draft"
        busy={busy}
        disabled={Boolean(reason)}
        disabledReason={reason}
      />
    </FormCard>
  );
}

/** No dummy submission or editable example credential. Route to the existing
 * signed, scoped planner only when the project already contains an app service. */
export function SupabasePlan({ canPlan, hasAppService, planHref, onCancel }: {
  canPlan: boolean;
  hasAppService: boolean;
  planHref?: string;
  onCancel: () => void;
}) {
  return (
    <section aria-label="Plan Supabase connection" className="mt-4 rounded-card border border-line bg-bg2 p-5 shadow-card sm:p-6">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 inline-flex shrink-0"><ServiceMark kind="supabase" size={24} /></span>
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Use an existing Supabase project</h2>
          <p className="mt-1 text-[13px] leading-[18px] text-ink-mute">Review how your app would use Supabase. Planning does not connect a database, collect credentials or deploy anything.</p>
          {!hasAppService ? <p className="mt-3 text-[13px] text-ink">Add an app service from GitHub or a Docker image first.</p> : !canPlan ? <p className="mt-3 text-[13px] text-ink">A workspace admin can review a connection when private beta setup is available.</p> : <p className="mt-3 text-[13px] text-ink">Choose the service and dependency under Settings → Connections.</p>}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <Button variant="ghost" onClick={onCancel}>Back</Button>
        <LinkButton href="/samples/railway/connections" variant="link">Connection guide</LinkButton>
        {canPlan && hasAppService && planHref && <LinkButton href={planHref} arrow>Open connection planning</LinkButton>}
      </div>
    </section>
  );
}

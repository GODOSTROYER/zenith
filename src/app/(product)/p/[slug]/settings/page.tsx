"use client";
/**
 * Project settings — the environments and the policy that guards them, cloud
 * connections and the exact access each one holds, secrets, alert delivery,
 * the export bundle, and deleting the project.
 *
 * Workspace-level sections (the workspace name, members, hosting and billing)
 * live in workspace Settings now; this page keeps a row for each that links to
 * its home, so old `#workspace`, `#members` and `#billing` links still land.
 * Sections that also have a canvas panel keep their controls here and link to
 * that panel.
 *
 * Two rules shape this screen. Every control is role-gated where it is
 * rendered, so nothing here fails only after a plan dialog has been walked
 * through; and every mutation is plan-first, so what a button will do is
 * readable before it does it.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowRight, FileCode2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { SectionHeader } from "@/components/ui/section-header";
import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { useSelectedEnv } from "@/components/screens/project-data";
import { ActionConfirm, ErrorNote } from "@/components/screens/shared";
import { useShell } from "@/components/shell/shell-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useGate } from "./access";
import { AlertChannelsSection } from "./settings-alerts";
import { ConnectionsSection } from "./connections";
import { EnvironmentsSection } from "./environments";
import { SecretsSection } from "./secrets";
import { providersOf } from "./shared";
import { SettingsNavigation } from "./settings-navigation";
import styles from "./settings.module.css";

const SECTIONS = [
  { id: "workspace", label: "Workspace" },
  { id: "environments", label: "Environments" },
  { id: "connections", label: "Connections" },
  { id: "secrets", label: "Secrets" },
  { id: "alerts", label: "Alerts" },
  { id: "export", label: "Export" },
  { id: "danger", label: "Danger zone" },
];

/** Workspace-level settings that used to be repeated here, and where each one lives now. */
const MOVED = [
  { id: "workspace-name", title: "Workspace name", where: "General", href: "/workspace/general" },
  { id: "members", title: "Members and roles", where: "Team & access", href: "/workspace/team" },
  { id: "billing", title: "Hosting and billing", where: "Usage → Billing", href: "/usage/billing" },
] as const;

const ExportPanel = dynamic(() => import("@/components/screens/export-panel").then((m) => m.ExportPanel), {
  loading: () => <Skeleton height={120} />,
});

/** A small accent link with an arrow: "Cloud accounts →". */
function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-8 shrink-0 items-center gap-1.5 text-[13px] font-semibold text-signal-text underline-offset-4 hover:underline"
    >
      {children}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </Link>
  );
}

export default function SettingsPage() {
  const { data, env, projectId, refresh } = useSelectedEnv();
  const { boot, error: bootError, refresh: refreshShell } = useShell();
  const gate = useGate();
  const router = useRouter();
  const href = useProjectHref();
  const [deleting, setDeleting] = useState(false);
  const [showBundle, setShowBundle] = useState(false);
  const scrollRoot = useRef<HTMLDivElement>(null);

  const role = boot?.role;
  const connections = useMemo(() => boot?.connections ?? [], [boot]);
  const providers = useMemo(() => providersOf(boot), [boot]);
  const providerById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);

  // Older links land on /settings#members or #environments. The section does
  // not exist yet at first paint, so the browser's own hash jump lands
  // nowhere — do it again once the payload is in.
  const ready = !!data && !!boot;
  useEffect(() => {
    if (!ready) return;
    const target = window.location.hash.slice(1);
    if (target) document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [ready]);

  if (!data)
    return (
      <div className="h-full overflow-y-auto">
        <PageLayout width="view">
          <div className="space-y-4" aria-busy="true" aria-label="Loading project settings">
            <Skeleton height={36} width="14rem" />
            <Skeleton height={18} width="20rem" />
            <div className="pt-6">
              <Skeleton height={220} />
            </div>
          </div>
        </PageLayout>
      </div>
    );

  const done = () => {
    refresh();
    refreshShell();
  };
  const deleteGate = gate(role, "project.delete");

  return (
    <div ref={scrollRoot} className={styles.page}>
      <PageLayout width="view">
      <PageHeader
        title="Project settings"
        meta={[
          <>Project <span className="font-medium text-ink">{data.project.name}</span></>,
          <>Workspace <span className="font-medium text-ink">{boot?.workspace.name ?? "Loading…"}</span></>,
          <>Your access <span className="font-medium text-ink">{role ?? "Loading…"}</span></>,
        ]}
        actions={<SectionLink href="/workspace">Workspace settings</SectionLink>}
      />
      <div className={styles.layout}>
      <SettingsNavigation sections={SECTIONS} scrollRoot={scrollRoot} />

      <div className={styles.content}>
        {/* -------------------------------- workspace ----------------------- */}
        <section id="workspace" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Workspace"
            body="The workspace name, its members and its hosting plan are shared by every project, so they are managed in workspace settings."
          />
          {bootError ? <ErrorNote error={bootError} /> : null}
          <Card padded={false}>
            <ul className="divide-y divide-line">
              {MOVED.map((row) => (
                <li key={row.id} id={row.id} className={styles.anchor}>
                  <ListRow
                    title={row.title}
                    subtitle={`Managed in workspace settings → ${row.where}`}
                    trailing={
                      row.id === "workspace-name" && boot ? (
                        <span className="text-[13px] text-ink-mute">{boot.workspace.name}</span>
                      ) : undefined
                    }
                    href={row.href}
                    className="px-4 sm:px-5"
                  />
                </li>
              ))}
            </ul>
          </Card>
        </section>

        {/* ------------------------------ environments ---------------------- */}
        <section id="environments" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Environments"
            body="Review each environment’s deployed revision, connection, budget, and approval policy. New environments can also be created from the environment menu in the top bar."
            action={<SectionLink href={href("", { panel: "environment-create" })}>New environment on the canvas</SectionLink>}
          />
          <EnvironmentsSection
            environments={data.environments}
            revisions={data.revisions}
            deployments={boot?.deployments ?? []}
            connections={connections}
            providerById={providerById}
            connectionsLoaded={!!boot}
            role={role}
            projectId={projectId}
            refresh={done}
          />
        </section>

        {/* ------------------------------ connections ----------------------- */}
        <section id="connections" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Connections"
            body="Provider connections shared by this workspace, with their last check and declared access. Health and setup for this project’s accounts are under Cloud accounts."
            action={<SectionLink href={href("cloud-accounts")}>Cloud accounts</SectionLink>}
          />
          <ConnectionsSection
            awsOnly={boot?.awsPrivateBeta === true}
            connections={connections}
            providers={providers}
            providerById={providerById}
            loaded={!!boot}
            error={bootError}
            role={role}
            projectId={projectId}
            refresh={done}
          />
        </section>

        {/* -------------------------------- secrets ------------------------- */}
        <section id="secrets" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Secrets"
            body="Inspect encrypted secret references and versions. Values stay on the server; only references appear in manifests, reviews, and exports. To add or remove a secret on one service, open the service on the canvas and use its Variables tab."
            action={<SectionLink href={href("")}>Open the canvas</SectionLink>}
          />
          {!boot ? (
            <Skeleton height={180} />
          ) : (
            <SecretsSection
              workspaceId={boot.workspace.id}
              workspaceName={boot.workspace.name}
              projectId={projectId}
              manifest={data.project.workingManifest}
              role={role}
            />
          )}
        </section>

        {/* -------------------------------- alerts -------------------------- */}
        <section id="alerts" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Alerts"
            body="Choose where workspace alerts are delivered. Without a delivery channel, alerts remain available in the application."
            action={<SectionLink href={href("overview/alerts")}>Alerts and health</SectionLink>}
          />
          <AlertChannelsSection projectId={projectId} role={role} />
        </section>

        {/* -------------------------------- export -------------------------- */}
        <section id="export" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Export"
            body="Everything Zenith generated for this environment, in files you can run yourself."
            action={<SectionLink href={href("source")}>Open manifest</SectionLink>}
          />
          <Card>
            <p className="max-w-[70ch] text-[13px] leading-relaxed text-ink-mute">
              The bundle for{" "}
              <span className="text-ink">{env?.name ?? "the selected environment"}</span> is
              generated on request: every file, plus a README naming the provider that produced
              them and whether they came from a deployed revision or the working copy. The Manifest
              page carries the same panel under its Export tab.
            </p>
            {showBundle ? (
              <div className="mt-5">
                <ExportPanel
                  environmentId={env?.id}
                  environmentName={env?.name}
                  workingManifest={data.project.workingManifest}
                />
              </div>
            ) : (
              <Button
                variant="quiet"
                className="mt-4"
                icon={<FileCode2 className="h-3.5 w-3.5" />}
                onClick={() => setShowBundle(true)}
              >
                Generate export bundle
              </Button>
            )}
          </Card>
        </section>

        {/* ------------------------------ danger zone ----------------------- */}
        <section id="danger" tabIndex={-1} className="space-y-4">
          <SectionHead
            title="Danger zone"
            body="Permanent record removal. Review the exact impact before confirming."
          />
          <Card className="border-err/25">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-[14px] font-medium text-ink">Delete this project</h3>
                <p className="mt-1 max-w-[62ch] text-[13px] text-ink-mute">
                  Removes {data.project.name}, its environments, revisions, deployment records and
                  findings from Zenith. Nothing in your cloud or in the sandbox is torn down: if an
                  environment is running something, it keeps running and Zenith loses the way back
                  to it. The plan lists the exact counts before you confirm.
                </p>
              </div>
              <Button
                variant="danger"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                disabled={!!deleteGate}
                disabledReason={deleteGate}
                onClick={() => setDeleting(true)}
              >
                Delete project
              </Button>
            </div>
          </Card>
          <p className="text-[12.5px] text-ink-faint">
            Deleting a single environment lives on its card under Environments.
          </p>
        </section>
      </div>
      </div>
      </PageLayout>

      {/* ------------------------------ confirmations ---------------------- */}
      {deleting && (
        <ActionConfirm
          open
          onClose={() => setDeleting(false)}
          actionId="project.delete"
          input={{ projectId }}
          scope={{ projectId }}
          title={`Delete the project ${data.project.name}`}
          confirmLabel="Delete project"
          danger
          typeToConfirm={data.project.name}
          onDone={() => {
            setDeleting(false);
            refreshShell();
            router.push("/overview");
          }}
        />
      )}
    </div>
  );
}

function SectionHead({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <SectionHeader
      as="h2"
      title={title}
      action={action}
      description={<span className="block max-w-[70ch] text-[13.5px] leading-relaxed">{body}</span>}
      className={styles.sectionHead}
    />
  );
}

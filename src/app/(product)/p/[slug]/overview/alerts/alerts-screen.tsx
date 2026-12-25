"use client";
/**
 * 27 Alerts and health — "Spot a slow service and check the rest of the
 * project."
 *
 * Real: the alerts feed (open + recent alerts, rules, acknowledge, rule
 * create/edit through the existing dialogs), the running revision's services
 * and resources, their D6 status from (simulated) health.
 * Example data, chipped once per region: the response-time chart and sentence,
 * the subject's metrics, CPU and memory per service, the metric thresholds.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { AlertRule } from "@/lib/domain/types";
import { useProjectAlerts } from "@/lib/client/alerts";
import { useRunningSystem } from "@/lib/client/project-views-running";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/action-confirm";
import { Button } from "@/components/ui/button";
import { useShell, requiredRoleOf } from "@/components/shell/shell-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { roleShortfall } from "@/lib/domain/roles";
import { serviceKindOf } from "@/lib/view/service-kind";
import { subjectName } from "@/lib/view/project-views-model";
import { envTitle, logsSince, recentAlertRows, selectIncident } from "@/lib/view/project-views-alerts";
import { AckDialog, CreateDialog, EditDialog } from "../../observe/alert-dialogs";
import { IncidentCard } from "./incident-card";
import { ServiceHealth, type HealthRow } from "./service-health";
import { AskGimbal, MetricsSummary, RecentAlerts, Thresholds } from "./alerts-aside";
import { LinkButton } from "./link-button";

type Dialog = { kind: "create" } | { kind: "edit"; rule: AlertRule } | { kind: "ack"; eventId: string };

const DELIVERY_UNKNOWN = "Alerts always show here in Zenith.";

export function AlertsScreen() {
  const sys = useRunningSystem();
  const { boot, catalog } = useShell();
  const href = useProjectHref();
  const envId = sys.env?.id ?? "";
  const envName = sys.env?.name ?? "this environment";
  const feed = useProjectAlerts(sys.projectId, sys.env?.id);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const role = boot?.role;
  const ackShortfall = roleShortfall(requiredRoleOf(catalog, "alerts.acknowledge", "editor"), role, "Acknowledging an alert");
  const ruleShortfall = roleShortfall(requiredRoleOf(catalog, "alerts.updateRule", "editor"), role, "Changing alert rules");

  const view = selectIncident(feed.open);
  const manifest = sys.running?.manifest;
  const primary = sys.nodes.find((n) => n.id === sys.primaryServiceId);
  const service = primary ? { id: primary.id, name: primary.name, subject: subjectName(primary.name) } : undefined;

  const rows: HealthRow[] = useMemo(
    () =>
      sys.nodes.map((n) => ({
        id: n.id,
        name: n.name,
        mark: manifest ? serviceKindOf(manifest, n.id).mark : "unknown",
        status: sys.statuses[n.id]!,
        href: href("", { panel: "service", service: n.id }),
      })),
    [sys.nodes, sys.statuses, manifest, href]
  );
  const alertRows = useMemo(
    () => recentAlertRows(feed.open, feed.data?.recent ?? [], sys.now),
    [feed.open, feed.data?.recent, sys.now]
  );

  const scope = { projectId: sys.projectId, environmentId: envId };
  const delivery = feed.data?.delivery ?? DELIVERY_UNKNOWN;
  const done = () => {
    setDialog(null);
    feed.refresh();
  };
  const ackEvent = dialog?.kind === "ack" ? [...feed.open].find((e) => e.id === dialog.eventId) : undefined;
  const alertId = view.kind === "alert" ? view.alert.id : undefined;

  const breadcrumb = (
    <span className="hidden text-[14px] text-ink-mute sm:inline">
      {sys.data.project.name} <span aria-hidden="true">/</span> {envTitle(envName)}
    </span>
  );

  const main = (
    <>
      <IncidentCard
        view={view}
        ready={Boolean(feed.data) || Boolean(feed.error)}
        envId={envId}
        envName={envName}
        deployed={sys.deployed}
        service={service}
        revisionId={sys.running?.id}
        logsHref={href("logs", { service: service?.id, since: logsSince(view, sys.now) })}
        incidentHref={alertId ? href("", { panel: "incident", alert: alertId }) : undefined}
        deploysHref={href("deploys")}
        ruleCount={feed.rules.length}
        uncheckedRules={sys.provider.sandbox ? 0 : feed.rules.filter((r) => r.kind === "health_degraded" || r.kind === "replicas_below").length}
        feedFailed={!feed.data && Boolean(feed.error)}
        ruleShortfall={ruleShortfall}
        ackShortfall={ackShortfall}
        onAddRule={() => setDialog({ kind: "create" })}
        onAck={() => alertId && setDialog({ kind: "ack", eventId: alertId })}
      />
      {sys.runningError ? (
        <div className="mt-10 space-y-3">
          <ErrorNote error={sys.runningError} />
          <Button size="sm" onClick={sys.retryRunning}>
            Try again
          </Button>
        </div>
      ) : (
        <ServiceHealth
          rows={rows}
          envId={envId}
          revisionId={sys.running?.id}
          loading={sys.runningLoading}
          simulated={sys.health?.simulated ?? sys.provider.sandbox}
          empty={
            <>
              Nothing is deployed to {envName} yet, so there are no services to check.{" "}
              <Link href={href("deploys")} className="font-medium text-signal-text underline-offset-4 hover:underline">
                Go to Deploys
              </Link>
            </>
          }
        />
      )}
      {sys.health?.unavailable && !sys.runningError && (
        <p className="mt-4 text-[13.5px] leading-6 text-ink-mute">{sys.health.unavailable.message} {sys.health.unavailable.fix}</p>
      )}
      {sys.healthError && !sys.runningError && (
        <ErrorNote className="mt-4" error={sys.healthError} />
      )}
    </>
  );

  const aside = (
    <>
      {service && sys.deployed && (
        <MetricsSummary
          envId={envId}
          service={service}
          revisionId={sys.running?.id}
          hrefFor={(metric) => href("metrics", { service: service.id, metric })}
        />
      )}
      <RecentAlerts
        rows={alertRows}
        loading={!feed.data && !feed.error}
        error={feed.error}
        onRetry={feed.refresh}
        envName={envName}
        ackShortfall={ackShortfall}
        onAck={(row) => setDialog({ kind: "ack", eventId: row.id })}
        incidentHref={(id) => href("", { panel: "incident", alert: id })}
      />
      <Thresholds
        envId={envId}
        serviceId={service?.id}
        revisionId={sys.running?.id}
        rules={feed.rules}
        kinds={feed.data?.kinds}
        ruleShortfall={ruleShortfall}
        onAddRule={() => setDialog({ kind: "create" })}
        onEditRule={(rule) => setDialog({ kind: "edit", rule })}
      />
      <AskGimbal
        href={href("", {
          panel: "gimbal",
          ...(view.kind === "alert" ? { alert: view.alert.id } : {}),
          ask:
            view.kind === "alert"
              ? "Why did this alert fire?"
              : "Is this environment healthy?",
        })}
        label={view.kind === "alert" ? "Ask Gimbal about this alert" : `Ask Gimbal about ${envName}`}
      />
    </>
  );

  return (
    <PageLayout width="view">
      <PageHeader
        title="Alerts and health"
        className="!mb-6"
        actions={
          <>
            {breadcrumb}
            <LinkButton href={href("overview")} icon={<ArrowLeft aria-hidden="true" className="h-4 w-4" />} className="ml-2 sm:ml-6">
              <span className="hidden sm:inline">Back to Overview</span>
              <span className="sm:hidden">Overview</span>
            </LinkButton>
          </>
        }
      />
      <TwoColumn main={main} aside={aside} asideWidth="md" asideLabel="Metrics and recent alerts" />

      {dialog?.kind === "create" && feed.data && (
        <CreateDialog
          kinds={feed.data.kinds}
          scope={scope}
          environmentName={envName}
          channels={feed.channels}
          delivery={delivery}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === "edit" && feed.data && (
        <EditDialog
          rule={dialog.rule}
          kinds={feed.data.kinds}
          scope={scope}
          channels={feed.channels}
          delivery={delivery}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {ackEvent && <AckDialog event={ackEvent} scope={scope} onClose={() => setDialog(null)} onDone={done} />}
    </PageLayout>
  );
}

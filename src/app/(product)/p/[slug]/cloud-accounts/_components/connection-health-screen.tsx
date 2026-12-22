"use client";
/**
 * 46 Connection health, state 1 — every account Zenith can deploy through.
 *
 * Rows are the workspace's real connections (bootstrap `connections`, status +
 * `lastCheckedAt`; platform `ConnectionView.status` when the platform list
 * answers), then each designed provider with no connection: "Not connected",
 * or "Planned" for providers that cannot be connected (D2). "Check again" runs
 * the real `connection.check` on every connection that is not revoked.
 */
import Link from "next/link";
import { useState } from "react";
import { History, ShieldCheck } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { useRunAction } from "@/components/screens/use-run-action";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/list-row";
import { StatusBadge } from "@/components/ui/status-badge";
import { useToasts } from "@/components/ui/toast";
import {
  checkGate,
  checkableConnections,
  formatUtcTime,
  connectionHealth,
  type HealthRow,
} from "@/lib/view/setup-connections";
import { CloudError, CloudSkeleton, Mark } from "./parts";
import { useCloudData, useCloudHref } from "./use-cloud-data";

export function ConnectionHealthScreen({ awsOnly = false }: { awsOnly?: boolean } = {}) {
  const data = useCloudData();
  const { href, carry } = useCloudHref();
  const toasts = useToasts();
  const { run } = useRunAction();
  const [checking, setChecking] = useState(false);

  const targets = checkableConnections(data.connections, awsOnly).filter(c => !data.views?.some(v => v.id === (c.platformConnectionId ?? c.id) && v.provider === c.provider && v.status === "revoked"));
  const gate = checkGate(data.role);
  const health = connectionHealth({ providers: data.providers, connections: data.connections, views: data.views });
  const checked = formatUtcTime(health.checkedAt);

  async function checkAgain() {
    if (checking || targets.length === 0) return;
    setChecking(true);
    let passed = 0;
    try {
      for (const conn of targets) {
        const result = await run("connection.check", { input: { connectionId: conn.id } }, { silent: true, busyKey: conn.id });
        if (result) passed += 1;
      }
    } finally {
      setChecking(false);
      data.refresh();
    }
    if (passed === targets.length)
      toasts.push({ kind: "ok", title: `Checked ${targets.length} ${targets.length === 1 ? "connection" : "connections"}. Recorded checks passed.` });
  }

  const linkFor = (row: HealthRow): string | undefined => {
    switch (row.link.kind) {
      case "connection":
        return href(`health/${encodeURIComponent(row.link.connectionId)}`);
      case "connect":
        return carry(row.link.href);
      case "cloud-accounts":
        return href();
      default:
        return undefined;
    }
  };

  const rows = data.ready ? health.rows : [];

  return (
    <PageLayout width="document">
      <PageHeader
        back={{ href: href(), label: "Cloud accounts" }}
        secondaryActions={
          <Button
            variant="quiet"
            busy={checking}
            disabled={!data.ready || targets.length === 0 || Boolean(gate)}
            disabledReason={!data.ready ? "Still loading your connections." : gate ?? "There is no connection to check yet."}
            icon={<History aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
            onClick={checkAgain}
          >
            Check again
          </Button>
        }
        title="Connection health"
        meta="Check which accounts Zenith can use for deployments."
      />
      <TwoColumn
        asideWidth="md"
        asideLabel="Deployment access"
        main={
          <section aria-labelledby="cloud-accounts-heading">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-3">
              <h2 id="cloud-accounts-heading" className="text-[17px] font-semibold leading-6 text-ink">
                Cloud accounts
              </h2>
              {data.ready && (
                <span className="text-[13px] text-ink-mute">
                  {checked ? (
                    <>
                      Last checked <span aria-hidden="true">·</span> <span className="tabular-nums">{checked}</span>
                    </>
                  ) : (
                    "Not checked yet"
                  )}
                </span>
              )}
            </div>
            {data.loading ? (
              <div className="pt-4">
                <CloudSkeleton />
              </div>
            ) : !data.ready ? (
              <div className="pt-4">
                <CloudError error={data.error} onRetry={data.refresh} />
              </div>
            ) : (
              <>
                {!rows.some(r => r.connectionId) && (
                  <p className="border-b border-line py-4 text-[13.5px] text-ink-mute">
                    No account is connected yet. Connect one from{" "}
                    <Link href={href()} className="font-medium text-signal-text hover:underline">
                      Cloud accounts
                    </Link>
                    .
                  </p>
                )}
                <ul aria-label="Cloud accounts" className="flex flex-col">
                  {rows.map((row) => (
                    <ListRow
                      key={row.key}
                      as="li"
                      leading={
                        <span className="inline-flex h-8 w-8 items-center justify-center">
                          <Mark kind={row.mark} />
                        </span>
                      }
                      title={row.title}
                      subtitle={row.subtitle}
                      trailing={
                        <StatusBadge tone={row.pill.tone} variant="pill">
                          {row.pill.word}
                        </StatusBadge>
                      }
                      href={linkFor(row)}
                      chevron={Boolean(linkFor(row))}
                    />
                  ))}
                </ul>
              </>
            )}
          </section>
        }
        aside={
          <DetailCard
            tone="inset"
            divided={false}
            icon={<ShieldCheck aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />}
            title="Deployment access"
            footer={
              <p className="text-[13.5px] leading-5 text-ink-mute">
                “Check again” re-checks deployment connections. Check platform-only accounts from their detail page. Change your project’s host in{" "}
                <Link href={href()} className="font-medium text-ink underline-offset-4 hover:underline">
                  Cloud accounts
                </Link>
                .
              </p>
            }
          >
            <p className="text-[13.5px] leading-5 text-ink-mute">
              Zenith checks account access before deploys. This check does not change running services or verify their health.
            </p>
          </DetailCard>
        }
      />
    </PageLayout>
  );
}

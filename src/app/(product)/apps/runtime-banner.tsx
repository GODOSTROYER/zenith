/**
 * What is behind every app in this workspace: the service that answers the
 * private URLs, and the machines that can build what you publish.
 *
 * Both descriptions come from the API and are shown word for word — the
 * runtime names itself, and each build runner states its own isolation
 * boundary. This screen must never soften either one.
 *
 * The API lists every runner it knows about rather than the one it would pick,
 * so this panel reports availability per runner and refuses to imply a build
 * will work when none of them can run.
 */
import { DetailCard } from "@/components/flow/detail-card";
import { Callout } from "@/components/ui/callout";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { StatusBadge } from "@/components/ui/status-badge";
import type { BuilderInfo, RuntimeInfo } from "@/lib/client/hosted";

export interface RuntimeBannerProps {
  runtime: RuntimeInfo;
  builders?: BuilderInfo[];
  buildsPaused?: boolean;
  buildsPausedReason?: string;
  className?: string;
}

const STATEMENT = "max-w-[72ch] text-[13px] leading-relaxed text-ink-mute";

/**
 * A summary list first (what is up, what is not), then every statement the
 * API made, in full: the runtime's own label and each runner's own isolation
 * boundary. The summary only counts what the statements below say.
 */
export function RuntimeBanner({
  runtime,
  builders,
  buildsPaused = false,
  buildsPausedReason,
  className,
}: RuntimeBannerProps) {
  const serving = runtime.availability.available;
  const rows = builders ?? [];
  const ready = rows.filter((b) => b.availability.available).length;
  const anyBuilder = ready > 0;

  return (
    <DetailCard
      title="Where your apps run"
      subtitle="The service that answers your private URLs, and the machines that can build what you publish."
      className={className}
    >
      <KeyValueList dense aria-label="Hosting availability">
        <KeyValueRow
          label="Serving"
          value={
            <StatusBadge tone={serving ? "ok" : "err"} variant="pill">
              {serving ? "Available" : "Unavailable"}
            </StatusBadge>
          }
        />
        <KeyValueRow
          label="Building"
          value={
            rows.length === 0 ? (
              <StatusBadge tone="idle" variant="pill">Not reported</StatusBadge>
            ) : (
              <StatusBadge tone={anyBuilder ? "ok" : "warn"} variant="pill">
                {`${ready} of ${rows.length} ${rows.length === 1 ? "runner" : "runners"} ready`}
              </StatusBadge>
            )
          }
        />
        {buildsPaused && (
          <KeyValueRow
            label="New builds"
            value={<StatusBadge tone="warn" variant="pill">Paused</StatusBadge>}
          />
        )}
      </KeyValueList>

      <div className="mt-5 space-y-6 border-t border-line pt-5">
        <section className="space-y-3">
          <h3 className="text-[14px] font-semibold text-ink">Serving</h3>
          <p className="max-w-[72ch] text-[14px] leading-relaxed text-ink">{runtime.label}</p>
          {!serving && (
            <Callout tone="err" title="Apps cannot be served right now" compact>
              <p>{runtime.availability.reason ?? "The runtime did not say why it is unavailable."}</p>
              {runtime.availability.fix && (
                <p className="mt-1 text-ink-mute">{runtime.availability.fix}</p>
              )}
            </Callout>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-[14px] font-semibold text-ink">Building</h3>
          {rows.length === 0 ? (
            <p className={STATEMENT}>
              The server did not report any build runner, so this screen cannot say whether a publish
              would build here. Try again after a reload.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((builder) => (
                <li key={builder.id} className="min-w-0 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
                    <p className="min-w-0 flex-1 text-[14px] font-medium text-ink">{builder.label}</p>
                    <StatusBadge tone={builder.availability.available ? "ok" : "idle"}>
                      {builder.availability.available ? "Ready" : "Unavailable"}
                    </StatusBadge>
                  </div>
                  <p className={`mt-1 ${STATEMENT}`}>{builder.boundary}</p>
                  {!builder.availability.available && builder.availability.reason && (
                    <p className={`mt-1 ${STATEMENT}`}>
                      Unavailable: {builder.availability.reason}
                      {builder.availability.fix ? ` ${builder.availability.fix}` : ""}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}

          {rows.length > 0 && !anyBuilder && (
            <Callout tone="warn" title="Nothing can be built here right now" compact>
              <p>
                None of the build runners this install knows about can run, so a publish would be
                refused before it started.
              </p>
            </Callout>
          )}

          {buildsPaused && (
            <Callout tone="warn" title="Builds are paused" compact>
              <p>
                {buildsPausedReason ??
                  "Spending reached the monthly envelope for this workspace, so new builds are paused. Apps that are already published keep serving."}
              </p>
            </Callout>
          )}
        </section>
      </div>
    </DetailCard>
  );
}

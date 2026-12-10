"use client";
/**
 * VM prices across clouds from the published compute catalog (PR #67,
 * `POST /api/platform/v1/environments/[id]/compute-recommendations`).
 *
 * The browser calls that route directly: it accepts the signed-in session
 * (`callerOf`), same origin, with the workspace named in a header. Nothing is
 * re-implemented here; this only lays the answer out:
 *  - every price is a compute-only list price for one VM, with the catalog
 *    version and the date of its price evidence;
 *  - latency is shown only when an operator probe measured it, else "Not measured";
 *  - any provider string renders (the catalog may add providers), named generically;
 *  - an unpublished catalog, a refused request and a network failure each say
 *    what happened and who can fix it.
 * "Use this cloud" hands the choice to the planner, which opens the plan-first
 * `env.setTarget` review; nothing is saved from here.
 */
import { useRef, useState } from "react";
import { Cpu } from "lucide-react";
import { fmtUsd } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { SimulatedChip } from "@/components/cost/cost-provenance";
import { cloudName } from "@/components/placement/cloud-name";
import { SignerUnavailableNote } from "@/components/placement/setup-help";
import { computeRequestBody, type ComputeMinimum } from "@/components/placement/compute-request";

/* ------------------------------- wire shapes ------------------------------ */
// Declared loosely on purpose: providers and optional fields may grow as the
// catalog backend changes. Only what is rendered is read.

interface WireOffer {
  id: string;
  provider: string;
  region: string;
  zone?: string;
  instanceType: string;
  vcpus: number;
  memoryMiB: number;
  price: { hourlyUsd: string; effectiveAt?: string; source?: { retrievedAt?: string } } | null;
}
export interface WireComputeCandidate {
  offer: WireOffer;
  monthlyComputeUsd: string;
  /** fix/cloud-catalog: compute plus requested egress, USD/month decimal string (preferred) */
  monthlyComparedUsd?: string;
  /** fix/cloud-catalog: price evidence and its capture date */
  priceBasis?: string;
  priceCapturedOn?: string;
  weightedLatencyP95Ms: number | null;
  requiresConnection?: boolean;
  costScope?: string;
  warnings?: string[];
}
export interface WireComputeResponse {
  environmentId: string;
  policy?: { note?: string };
  /** fix/cloud-catalog: which catalog answered (live, public snapshot, or both) */
  catalog?: { source?: string; version?: string; generatedAt?: string; snapshot?: { capturedOn?: string } };
  result: {
    latency?: { basis?: string; measured?: boolean; note?: string };
    catalogVersion: string;
    catalogGeneratedAt?: string;
    asOf?: string;
    chosen: WireComputeCandidate | null;
    alternatives: WireComputeCandidate[];
    /** Best fit per cloud (fix/cloud-catalog); any provider key may appear. */
    providers?: Record<string, { considered?: number; eligible?: number; best?: WireComputeCandidate | null } | undefined>;
    consideredCount?: number;
    eligibleCount?: number;
    rejectedCount?: number;
    exclusions?: string[];
    warnings?: string[];
  };
}

export type ComputeOutcome =
  | { kind: "ok"; data: WireComputeResponse }
  | { kind: "catalog_unavailable"; message: string; fix?: string; reason?: string }
  | { kind: "signer_unavailable" }
  | { kind: "invalid"; message: string; fix?: string }
  | { kind: "refused"; status: number; message: string; fix?: string }
  | { kind: "network"; message: string };

const CATALOG_REASONS = new Set(["compute_catalog_unavailable", "compute_catalog_invalid"]);

/** Read the platform error envelope, keeping its code and reason (the shared client drops them). */
export async function requestComputeRecommendations(
  workspaceId: string,
  environmentId: string,
  body: unknown,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<ComputeOutcome> {
  let res: Response;
  try {
    res = await fetcher(`/api/platform/v1/environments/${encodeURIComponent(environmentId)}/compute-recommendations`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", "x-zenith-workspace": workspaceId },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    return { kind: "network", message: "Zenith could not be reached. Check your connection, then compare again." };
  }
  const payload = (await res.json().catch(() => undefined)) as
    | (WireComputeResponse & { error?: { code?: string; message?: string; fix?: string; details?: { reason?: string } } })
    | undefined;
  const err = payload?.error;
  if (res.ok && payload && !err && payload.result) return { kind: "ok", data: payload };
  const code = err?.code;
  const reason = err?.details?.reason;
  if (code === "signer_unavailable") return { kind: "signer_unavailable" };
  if (res.status === 503 && code === "platform_store_unavailable" && (!reason || CATALOG_REASONS.has(reason)))
    return { kind: "catalog_unavailable", message: err?.message ?? "The compute catalog is unavailable.", ...(err?.fix ? { fix: err.fix } : {}), ...(reason ? { reason } : {}) };
  if (res.status === 400) return { kind: "invalid", message: err?.message ?? "The request was refused.", ...(err?.fix ? { fix: err.fix } : {}) };
  if (res.ok) return { kind: "network", message: "Zenith answered with an unexpected response. Reload and compare again." };
  return { kind: "refused", status: res.status, message: err?.message ?? `The comparison failed (${res.status}).`, ...(err?.fix ? { fix: err.fix } : {}) };
}

/* --------------------------------- helpers -------------------------------- */

const day = (iso: string | undefined): string | undefined => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : undefined);

/** Price evidence date: when the rate took effect, else when it was retrieved. */
export function evidenceDate(c: WireComputeCandidate): string | undefined {
  return day(c.priceCapturedOn) ?? day(c.offer.price?.effectiveAt) ?? day(c.offer.price?.source?.retrievedAt);
}

/** The figure to show: the compared monthly price when the server sends it, else compute-only. */
export function candidateMonthly(c: WireComputeCandidate): string {
  return c.monthlyComparedUsd ?? c.monthlyComputeUsd;
}

const usd = (text: string): number => {
  const n = Number(text);
  return Number.isFinite(n) ? n : NaN;
};

export function computeCandidates(data: WireComputeResponse): WireComputeCandidate[] {
  const seen = new Set<string>();
  const out: WireComputeCandidate[] = [];
  // The overall pick, then the best fit of every cloud that has one (cheapest first) so the comparison spans
  // clouds even when one provider holds every top-N slot, then the remaining ranked alternatives.
  const perCloud = Object.values(data.result.providers ?? {}).map((p) => p?.best).filter((c): c is WireComputeCandidate => Boolean(c?.offer))
    .sort((a, b) => usd(a.monthlyComparedUsd ?? a.monthlyComputeUsd) - usd(b.monthlyComparedUsd ?? b.monthlyComputeUsd));
  for (const c of [...(data.result.chosen ? [data.result.chosen] : []), ...perCloud, ...(data.result.alternatives ?? [])]) {
    if (!c?.offer || seen.has(c.offer.id)) continue;
    seen.add(c.offer.id);
    out.push(c);
  }
  return out;
}


export interface CloudChoice {
  provider: string;
  region: string;
  candidateId?: string;
  catalogVersion?: string;
  monthlyUsd?: number;
  /** "AWS eu-west-1" */
  label: string;
  /** what the figure covers, for the review dialog's description */
  figureNote: string;
}

/* --------------------------------- panel ---------------------------------- */

export interface ComputeRecommendationsPanelProps {
  workspaceId: string;
  /** the environment the comparison is scoped to (the route needs one) */
  environment?: { id: string; name: string; simulated: boolean };
  minimum: ComputeMinimum;
  onUse?: (choice: CloudChoice) => void;
  /** test seam */
  fetcher?: typeof fetch;
}

export function ComputeRecommendationsPanel({ workspaceId, environment, minimum, onUse, fetcher }: ComputeRecommendationsPanelProps) {
  const [outcome, setOutcome] = useState<ComputeOutcome>();
  const [busy, setBusy] = useState(false);
  const [forEnv, setForEnv] = useState<string>();
  const turn = useRef(0);
  const current = outcome && forEnv === environment?.id ? outcome : undefined;

  const compare = async () => {
    if (!environment) return;
    const mine = ++turn.current;
    setBusy(true);
    const result = await requestComputeRecommendations(workspaceId, environment.id, computeRequestBody(minimum), fetcher);
    if (turn.current !== mine) return;
    setOutcome(result);
    setForEnv(environment.id);
    setBusy(false);
  };

  return (
    <Card
      title="VM prices across clouds"
      subtitle="Compute-only list prices for one VM from the published compute catalog. Disks, egress, load balancers and managed services are not included, so this is a floor, not your bill."
      actions={
        <Button
          variant="quiet"
          busy={busy}
          disabled={!environment || busy}
          disabledReason={busy ? "Prices are being compared." : "Choose an environment to compare for."}
          onClick={() => void compare()}
        >
          Compare VM prices
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] text-ink-mute">
          Request: at least <span className="font-mono">{minimum.minimumVcpus} vCPU</span> and <span className="font-mono">{minimum.minimumMemoryMiB} MiB</span>.{" "}
          {minimum.basis}
        </p>
        {!current ? (
          <EmptyState
            icon={<Cpu className="h-5 w-5" aria-hidden="true" />}
            title="No VM comparison yet"
            body={environment ? `Compare VM prices for ${environment.name}.` : "Choose an environment to compare VM prices for."}
          />
        ) : (
          <ComputeOutcomeView outcome={current} simulated={!!environment?.simulated} onUse={onUse} />
        )}
      </div>
    </Card>
  );
}

export function ComputeOutcomeView({ outcome, simulated, onUse }: { outcome: ComputeOutcome; simulated: boolean; onUse?: (choice: CloudChoice) => void }) {
  if (outcome.kind === "signer_unavailable") return <SignerUnavailableNote what="Comparing VM prices" />;
  if (outcome.kind === "catalog_unavailable")
    return (
      <Callout tone="warn" title="The compute price catalog is not published on this installation yet">
        <p>
          VM prices come from a catalog an operator collects and reconciles on a schedule; none is published here{outcome.reason === "compute_catalog_invalid" ? " that passes validation" : ""}.
        </p>
        <p className="mt-1">
          What the operator must do: run the compute catalog refresh (<code className="font-mono">deploy/compute-catalog/refresh-reconciled.sh</code>, see{" "}
          <code className="font-mono">deploy/compute-catalog/README.md</code>) so a reconciled generation is published, then set{" "}
          <code className="font-mono">ZENITH_COMPUTE_CATALOG_PATH</code> (and, in production, <code className="font-mono">ZENITH_COMPUTE_RECONCILIATION_DIR</code>) for this server.
        </p>
        {outcome.fix && <p className="mt-1 text-ink-mute">{outcome.fix}</p>}
        <p className="mt-1 text-ink-mute">Until then, the placement options above are priced from Zenith&apos;s dated service catalog.</p>
      </Callout>
    );
  if (outcome.kind === "invalid")
    return (
      <Callout tone="warn" title="This comparison cannot be made for this manifest">
        <p>{outcome.message}</p>
        {outcome.fix && <p className="mt-1 text-ink-mute">{outcome.fix}</p>}
      </Callout>
    );
  if (outcome.kind === "refused")
    return (
      <Callout tone="err" title="The comparison was refused">
        <p>{outcome.message}</p>
        {outcome.fix && <p className="mt-1 text-ink-mute">{outcome.fix}</p>}
      </Callout>
    );
  if (outcome.kind === "network")
    return (
      <Callout tone="err" title="The comparison did not complete">
        <p>{outcome.message}</p>
      </Callout>
    );

  const { result } = outcome.data;
  const rows = computeCandidates(outcome.data);
  const generated = day(result.catalogGeneratedAt);
  return (
    <div className="space-y-3">
      {result.latency?.note && <p className="text-[12px] text-ink-mute" data-testid="latency-note">{result.latency.note}</p>}
      {rows.length === 0 ? (
        <Callout tone="info" title="No VM in the catalog fits this request">
          <p>
            The published catalog has no eligible offer for this hardware
            {typeof result.consideredCount === "number" ? ` (${result.consideredCount} offers considered, ${result.rejectedCount ?? 0} ruled out)` : ""}. Prices older than a day are
            not used, so a catalog that has not refreshed recently also shows nothing here.
          </p>
          {(result.warnings ?? []).length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5">
              {(result.warnings ?? []).slice(0, 5).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </Callout>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="VM prices compared">
          <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
            <caption className="sr-only">VM prices compared across clouds</caption>
            <thead>
              <tr className="text-[12px] text-ink-mute">
                <th scope="col" className="py-1.5 pr-4 font-medium">Cloud and region</th>
                <th scope="col" className="py-1.5 pr-4 font-medium">Machine</th>
                <th scope="col" className="py-1.5 pr-4 font-medium">Monthly (compute only)</th>
                <th scope="col" className="py-1.5 pr-4 font-medium">Latency</th>
                <th scope="col" className="py-1.5 pr-4 font-medium">Price evidence</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c, i) => {
                const label = `${cloudName(c.offer.provider)} ${c.offer.region}`;
                const monthly = usd(candidateMonthly(c));
                const date = evidenceDate(c);
                return (
                  <tr key={c.offer.id} className="border-t border-line align-top" data-offer-id={c.offer.id}>
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-ink">{cloudName(c.offer.provider)}</span>
                        {i === 0 && result.chosen?.offer.id === c.offer.id && <Chip tone="signal">Cheapest fit</Chip>}
                        {c.requiresConnection && <Chip tone="warn" title="No verified connection for this provider in this workspace.">Not connected</Chip>}
                      </div>
                      <div className="font-mono text-[12px] text-ink-mute">
                        {c.offer.region}
                        {c.offer.zone ? ` / ${c.offer.zone}` : ""}
                      </div>
                    </th>
                    <td className="py-2 pr-4">
                      <div className="font-mono text-[12.5px]">{c.offer.instanceType}</div>
                      <div className="text-[12px] text-ink-faint">
                        {c.offer.vcpus} vCPU · {Math.round(c.offer.memoryMiB / 102.4) / 10} GiB
                      </div>
                    </td>
                    <td className="py-2 pr-4">
                      <div className="tnum font-mono text-ink">{Number.isFinite(monthly) ? fmtUsd(monthly) : candidateMonthly(c)}</div>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        <Chip>Estimate</Chip>
                        {simulated && <SimulatedChip />}
                      </div>
                    </td>
                    <td className="py-2 pr-4">
                      {c.weightedLatencyP95Ms === null || c.weightedLatencyP95Ms === undefined ? (
                        <span className="text-ink-mute" title="No operator latency probe has measured this region for your audience.">Not measured</span>
                      ) : (
                        <span className="tnum font-mono">{Math.round(c.weightedLatencyP95Ms)} ms p95 (measured)</span>
                      )}
                    </td>
                    <td className="py-2 pr-4 text-[12px] text-ink-mute">
                      <div>Catalog {result.catalogVersion}{outcome.data.catalog?.source === "public_price_snapshot" ? " (public price snapshot)" : ""}</div>
                      {c.priceBasis && <div>{c.priceBasis}</div>}
                      <div>{date ? `Prices as of ${date}` : "Price date not recorded"}</div>
                    </td>
                    <td className="py-2 text-right">
                      {onUse && (
                        <Button
                          size="sm"
                          aria-label={`Use this cloud: ${label}`}
                          onClick={() =>
                            onUse({
                              provider: c.offer.provider,
                              region: c.offer.region,
                              candidateId: c.offer.id,
                              catalogVersion: result.catalogVersion,
                              ...(Number.isFinite(monthly) ? { monthlyUsd: monthly } : {}),
                              label,
                              figureNote: `The VM comparison showed ${Number.isFinite(monthly) ? fmtUsd(monthly) : candidateMonthly(c)}/month for ${c.offer.instanceType} (${c.monthlyComparedUsd ? "compute plus requested egress" : "compute only"}). The plan below prices your whole working manifest on ${label}.`,
                            })
                          }
                        >
                          Use this cloud
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-faint">
        <span>Compute catalog {result.catalogVersion}</span>
        {generated && <span>Generated {generated}</span>}
        {typeof result.eligibleCount === "number" && <span>{result.eligibleCount} eligible offers</span>}
      </p>
      {(result.exclusions ?? []).length > 0 && (
        <details className="text-[12.5px] text-ink-mute">
          <summary className="cursor-pointer">Not included in these prices</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {(result.exclusions ?? []).map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

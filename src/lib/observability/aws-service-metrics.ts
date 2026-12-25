/**
 * The five figures the dashboard shows for one service, from CloudWatch.
 *
 *   cpu          AWS/ECS CPUUtilization, average, percent of the task's CPU
 *   memory       AWS/ECS MemoryUtilization, average, percent × the task size the driver read back, in MiB
 *   latency_p95  AWS/ApplicationELB TargetResponseTime, p95, in ms
 *   rps          AWS/ApplicationELB RequestCount, sum ÷ period
 *   errors       AWS/ApplicationELB HTTPCode_Target_5XX_Count ÷ RequestCount, percent
 *
 * The load balancer figures use the TargetGroup + LoadBalancer dimensions, so
 * they count one service even when several share a load balancer. A service
 * behind no load balancer has none, and says so.
 *
 * The bucket still being filled is never shown: a partial sum reads as a drop.
 * No datapoint is no reading, never zero. The one exception is the error count,
 * which CloudWatch leaves out when there were none: it is zero only in a
 * bucket whose request count was reported.
 */
import { CloudWatchClient, GetMetricDataCommand, type MetricDataQuery } from "@aws-sdk/client-cloudwatch";
import type { AwsSession } from "@/lib/credentials/types";
import type { Observation, ResourceGraph, ResourceNode } from "@/lib/resources/types";
import type { DashboardMetric } from "@/lib/view/dashboard-observability";
import type { SignalCode } from "@/lib/view/project-views-signals";
import { throwIfAborted } from "./abort";
import { awsContext, ecsServiceOf, loadBalancerDimension, targetGroupDimension, type AwsContext } from "./sources/aws-resolve";
import { abortable, chunk } from "./sources/util";

export interface MetricSample { serviceId: string; metric: DashboardMetric; t: string; v: number }
export interface ServiceMetricRead {
  samples: MetricSample[];
  /** why a metric has no reading; absent when it has one */
  codes: Map<string, Partial<Record<DashboardMetric, SignalCode>>>;
}
type NativeMetric = "cpu" | "memory" | "p95" | "requests" | "errors5xx";
const HTTP: readonly DashboardMetric[] = ["latency_p95", "rps", "errors"];
const MAX_SERVICES = 20;
const MAX_PAGES = 5;

/** The application load balancer in front of this service, when exactly one can be named. */
function loadBalancerOf(ctx: AwsContext, node: ResourceNode): string | undefined {
  const all = ctx.graph.nodes.filter((n) => n.kind === "load_balancer" && n.provider === "aws");
  const near = all.filter((n) => n.dependsOn.includes(node.address) || node.dependsOn.includes(n.address) ||
    ctx.graph.edges.some((e) => (e.from === n.address && e.to === node.address) || (e.to === n.address && e.from === node.address)));
  const found = [...new Set((near.length ? near : all).flatMap((n) => { const d = loadBalancerDimension(ctx, n); return d.ok ? [d.value] : []; }))];
  return found.length === 1 ? found[0] : undefined;
}
function memoryMbOf(ctx: AwsContext, node: ResourceNode): number | undefined {
  const read = ctx.observations.get(node.address)?.attributes.memoryMb;
  return read?.state === "known" && typeof read.value === "number" && read.value > 0 ? read.value : undefined;
}

export async function readServiceMetrics(session: AwsSession, graph: ResourceGraph, observations: readonly Observation[], services: readonly { serviceId: string; node: ResourceNode }[], rangeMs: number, now: number, signal: AbortSignal): Promise<ServiceMetricRead> {
  const ctx = awsContext(graph, observations);
  const period = rangeMs > 6 * 3_600_000 ? 300 : 60;
  const end = Math.floor((now - 60_000) / (period * 1000)) * period * 1000;
  const start = end - Math.ceil(rangeMs / (period * 1000)) * period * 1000;
  const codes: ServiceMetricRead["codes"] = new Map();
  const queries: MetricDataQuery[] = [];
  const owners: { serviceId: string; native: NativeMetric }[] = [];
  const memory = new Map<string, number>();
  const ask = (serviceId: string, native: NativeMetric, Namespace: string, MetricName: string, Stat: string, dims: Record<string, string>) => {
    queries.push({ Id: `m${owners.length}`, ReturnData: true, MetricStat: { Period: period, Stat, Metric: { Namespace, MetricName, Dimensions: Object.entries(dims).map(([Name, Value]) => ({ Name, Value })) } } });
    owners.push({ serviceId, native });
  };
  for (const { serviceId, node } of services.slice(0, MAX_SERVICES)) {
    const why: Partial<Record<DashboardMetric, SignalCode>> = {};
    codes.set(serviceId, why);
    const ecs = node.kind === "container_service" ? ecsServiceOf(ctx, node) : undefined;
    if (ecs?.ok) {
      const dims = { ClusterName: ecs.value.cluster, ServiceName: ecs.value.service };
      ask(serviceId, "cpu", "AWS/ECS", "CPUUtilization", "Average", dims);
      const mb = memoryMbOf(ctx, node);
      if (mb) { memory.set(serviceId, mb); ask(serviceId, "memory", "AWS/ECS", "MemoryUtilization", "Average", dims); }
      else why.memory = "not_recorded";
    } else why.cpu = why.memory = ecs ? "not_recorded" : "provider_unsupported";
    const tg = targetGroupDimension(ctx, node), lb = loadBalancerOf(ctx, node);
    if (tg.ok && lb) {
      const dims = { TargetGroup: tg.value, LoadBalancer: lb };
      ask(serviceId, "p95", "AWS/ApplicationELB", "TargetResponseTime", "p95", dims);
      ask(serviceId, "requests", "AWS/ApplicationELB", "RequestCount", "Sum", dims);
      ask(serviceId, "errors5xx", "AWS/ApplicationELB", "HTTPCode_Target_5XX_Count", "Sum", dims);
    } else for (const m of HTTP) why[m] = "not_recorded";
  }
  for (const { serviceId } of services.slice(MAX_SERVICES)) codes.set(serviceId, { cpu: "failed", memory: "failed", latency_p95: "failed", rps: "failed", errors: "failed" });
  if (!queries.length) return { samples: [], codes };

  /** native series, keyed by the END of each bucket */
  const series = new Map<string, Map<number, number>>(), refused = new Map<string, SignalCode>();
  const cw = session.client(CloudWatchClient);
  for (const part of chunk(queries, 100)) {
    let token: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      throwIfAborted(signal);
      const res = await abortable(cw.send(new GetMetricDataCommand({ StartTime: new Date(start), EndTime: new Date(end), MetricDataQueries: part, ScanBy: "TimestampDescending",
        ...(token ? { NextToken: token } : {}) }), { abortSignal: signal }), signal);
      for (const r of res.MetricDataResults ?? []) {
        if (!r.Id) continue;
        if (r.StatusCode === "Forbidden") refused.set(r.Id, "access_refused");
        else if (r.StatusCode === "InternalError") refused.set(r.Id, "failed");
        const points = series.get(r.Id) ?? new Map<number, number>();
        r.Timestamps?.forEach((t, i) => {
          const at = t.getTime() + period * 1000, v = r.Values?.[i];
          if (typeof v === "number" && Number.isFinite(v) && v >= 0 && at <= end) points.set(at, v);
        });
        series.set(r.Id, points);
      }
      token = res.NextToken;
      if (!token) break;
    }
  }

  const samples: MetricSample[] = [];
  const of = (serviceId: string, native: NativeMetric) => {
    const i = owners.findIndex((o) => o.serviceId === serviceId && o.native === native);
    return i < 0 ? undefined : { points: series.get(`m${i}`) ?? new Map<number, number>(), refused: refused.get(`m${i}`) };
  };
  const put = (serviceId: string, metric: DashboardMetric, native: ReturnType<typeof of>, value: (v: number, at: number) => number | undefined) => {
    if (!native) return;
    let any = false;
    if (!native.refused) for (const [at, raw] of native.points) {
      const v = value(raw, at);
      if (v !== undefined && Number.isFinite(v)) { samples.push({ serviceId, metric, t: new Date(at).toISOString(), v }); any = true; }
    }
    if (!any) codes.get(serviceId)![metric] = native.refused ?? "no_data_yet";
  };
  for (const { serviceId } of services.slice(0, MAX_SERVICES)) {
    const requests = of(serviceId, "requests"), errors = of(serviceId, "errors5xx");
    put(serviceId, "cpu", of(serviceId, "cpu"), (v) => Math.min(100, v));
    put(serviceId, "memory", of(serviceId, "memory"), (v) => (v / 100) * memory.get(serviceId)!);
    put(serviceId, "latency_p95", of(serviceId, "p95"), (v) => v * 1000);
    put(serviceId, "rps", requests, (v) => v / period);
    put(serviceId, "errors", requests && errors ? { ...requests, refused: requests.refused ?? errors.refused } : undefined,
      (v, at) => v > 0 ? Math.min(100, ((errors!.points.get(at) ?? 0) / v) * 100) : undefined);
  }
  return { samples, codes };
}

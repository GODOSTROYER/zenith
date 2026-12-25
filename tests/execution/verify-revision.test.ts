/**
 * verifyApplication after a release: a URL is published only for a hostname the provider chain ties to the released
 * digest. The prover is scripted here (tests/release-safety/aws/host-proof.test.ts covers the real one); what is
 * asserted is how each verdict becomes a step status, evidence and outputs.
 */
import { afterEach, describe, expect, it } from "vitest";
import { ReleaseSafetyService, createMemoryReleaseStore } from "@/lib/release-safety";
import { PROOF_STATEMENT, type HostProof, type HostProofInput, type ProofLink } from "@/lib/release-safety/serving";
import type { DriverContext } from "@/lib/drivers/types";
import { DEPLOYMENT, OP, WS, webDbManifest } from "./fakes/fixtures";
import { createWorld, type World } from "./fakes/world";

const SVC = "container_service/web";
const HOST = "app.atlas.zenith.test";
const DIGEST = `sha256:${"a".repeat(64)}`;
const image = (service = SVC) => ({ service, imageUri: `123456789012.dkr.ecr.us-east-1.amazonaws.com/web@${DIGEST}`, digest: DIGEST });

const worlds: World[] = [];
afterEach(() => { while (worlds.length) worlds.pop()!.dispose(); });

type Verdict = Pick<ProofLink, "verdict" | "code">;
interface Scripted { asked: HostProofInput[]; contexts: DriverContext[]; verdict: Verdict | ((i: HostProofInput) => Verdict); error?: Error }

async function released(opts: { verdict?: Scripted["verdict"]; serving?: World["workloads"]["serving"]; manifest?: ReturnType<typeof webDbManifest>; services?: string[]; prover?: boolean } = {}) {
  const svc = new ReleaseSafetyService({ store: createMemoryReleaseStore(), minProvenance: "pinned_digest", verifiers: [{ name: "test", verify: async () => ({ verified: true, level: "pinned_digest" }) }] });
  const w = createWorld({ releaseSafety: svc });
  worlds.push(w);
  if (opts.manifest) w.product.setManifest(opts.manifest);
  const script: Scripted = { asked: [], contexts: [], verdict: opts.verdict ?? { verdict: "proven", code: "answered" } };
  if (opts.prover !== false) Object.assign(w.workloads, {
    proveServing: async (ctx: DriverContext, input: HostProofInput): Promise<HostProof> => {
      script.asked.push(input);
      script.contexts.push(ctx);
      if (script.error) throw script.error;
      const v = typeof script.verdict === "function" ? script.verdict(input) : script.verdict;
      return { host: input.host, path: input.path, urlPath: input.urlPath, verdict: v.verdict, links: [{ step: "https", ...v, detail: "scripted" }], servedDigest: DIGEST, attempts: 1, checkedAt: "2026-01-01T00:00:00.000Z" };
    },
  });
  w.workloads.serving = "serving" in opts ? opts.serving : { digest: DIGEST, steady: true };
  await w.activities.markOperation({ operationId: OP, status: "running" });
  const lease = await w.lease();
  w.broker.approval = { approved: true, rejected: false, approvalId: "isolated-review" };
  await w.activities.deployWorkloads({ operationId: OP, lease, images: (opts.services ?? [SVC]).map(image) });
  await w.activities.runMigrations({ operationId: OP, lease });
  return { w, svc, script, verify: () => w.activities.verifyApplication({ operationId: OP }), body: () => w.evidence.ofKind("http_probe").at(-1)!.summary };
}

describe("a released revision", () => {
  it("proven: publishes the URL, with the claim and its evidence recorded", async () => {
    const r = await released();
    expect(await r.verify()).toMatchObject({ status: "passed", checks: 1, failed: 0, url: `https://${HOST}/` });
    expect(r.script.asked).toEqual([expect.objectContaining({ host: HOST, path: "/healthz", urlPath: "/", approvedDigest: DIGEST })]);
    const [run] = await r.svc.list(WS, { operationId: OP });
    expect(r.body()).toMatchObject({ scope: "revision-proven", deploymentId: DEPLOYMENT, statement: PROOF_STATEMENT, proofs: [{ service: SVC, result: "proven", releaseRunId: run.id, imageDigest: DIGEST, proof: { verdict: "proven" } }] });
    expect(r.w.product.outputs).toEqual([expect.objectContaining({ key: `url:${HOST}`, kind: "url", value: `https://${HOST}/` })]);
  });

  it.each([
    [{ verdict: "contradicted", code: "different_digest" }, "failed", 1],
    [{ verdict: "unproven", code: "throttled" }, "unknown", 0],
  ] as const)("%j: publishes no URL although the hostname answers 200", async (verdict, status, failed) => {
    const r = await released({ verdict });
    const result = await r.verify();
    expect(result).toMatchObject({ status, failed });
    expect(result).not.toHaveProperty("url");
    expect(r.body()).toMatchObject({ scope: "https-reachability-only", proofs: [{ code: verdict.code }] });
    expect(r.w.product.outputs.map((o) => o.kind)).toEqual(["text"]);
  });

  it("a prover that throws is unknown", async () => {
    const r = await released();
    r.script.error = new Error("socket hang up");
    expect(await r.verify()).toMatchObject({ status: "unknown", failed: 0 });
  });

  it("a release whose serving image could not be read is unknown, and the hostname is not even asked about", async () => {
    const r = await released({ serving: { steady: false } });
    expect(await r.verify()).toMatchObject({ status: "unknown" });
    expect(r.script.asked).toHaveLength(0);
    expect(r.body()).toMatchObject({ proofs: [{ code: "release_not_read_back" }] });
  });

  it("a provider that cannot establish it passes on reachability alone, and says so instead of publishing a URL", async () => {
    for (const r of [await released({ prover: false }), await released({ verdict: { verdict: "unproven", code: "not_supported" } })]) {
      const result = await r.verify();
      expect(result).toMatchObject({ status: "passed" });
      expect(result).not.toHaveProperty("url");
      expect(r.body()).toMatchObject({ scope: "https-reachability-only", proofs: [{ result: "not_supported" }] });
    }
  });

  it("does not prove a hostname that already failed to answer", async () => {
    const r = await released();
    r.w.prober.responses.set(HOST, { host: HOST, path: "/healthz", outcome: "responded", status: 502 });
    expect(await r.verify()).toMatchObject({ status: "failed" });
    expect(r.script.asked).toHaveLength(0);
  });

  it("asks with an observe session, never the deploy one", async () => {
    const r = await released();
    const before = r.w.credentials.sessions.length;
    await r.verify();
    expect(r.w.credentials.sessions.slice(before).map((c) => c.purpose)).toEqual(["observe"]);
  });
});

describe("a second service on a path of the same host", () => {
  const manifest = () => {
    const m = webDbManifest();
    m.services.push({ ...m.services[0], id: "svc-api", name: "api" });
    m.routes.push({ id: "rt-api", host: HOST, pathPrefix: "/api", tls: true, managedDns: true });
    m.bindings.push({ id: "b-api", from: "rt-api", to: "svc-api", capability: "http" });
    return m;
  };
  const services = [SVC, "container_service/api"];

  it("is proven on its own path", async () => {
    const r = await released({ manifest: manifest(), services });
    expect(await r.verify()).toMatchObject({ status: "passed", url: `https://${HOST}/` });
    expect(r.script.asked.map((a) => [a.service.address, a.path, a.urlPath, a.healthPath]).sort()).toEqual([["container_service/api", "/api", "/api", false], [SVC, "/healthz", "/", true]]);
    expect(r.w.product.outputs.map((o) => o.value).sort()).toEqual([`https://${HOST}/`, `https://${HOST}/api`]);
  });
  it("fails the step when it is contradicted", async () => {
    const r = await released({ manifest: manifest(), services, verdict: (i) => (i.urlPath === "/api" ? { verdict: "contradicted", code: "different_digest" } : { verdict: "proven", code: "answered" }) });
    expect(await r.verify()).toMatchObject({ status: "failed" });
  });
  it("is listed, not published, when it declares nothing that answers there", async () => {
    const r = await released({ manifest: manifest(), services, verdict: (i) => (i.urlPath === "/api" ? { verdict: "unproven", code: "no_declared_response" } : { verdict: "proven", code: "answered" }) });
    expect(await r.verify()).toMatchObject({ status: "passed", url: `https://${HOST}/` });
    expect(r.body()).toMatchObject({ scope: "https-reachability-only" });
    expect(r.w.product.outputs.map((o) => [o.kind, o.value])).toEqual([["url", `https://${HOST}/`], ["text", `https://${HOST}/api`]]);
  });
  it("loses every link of the host when a later check of it fails", async () => {
    const r = await released({ manifest: manifest(), services });
    await r.verify();
    const links = r.w.product.outputs.splice(0);
    expect(links.map((o) => o.kind)).toEqual(["url", "url"]);
    r.w.prober.responses.set(HOST, { host: HOST, path: "/healthz", outcome: "unreachable", reason: "timeout" });
    expect(await r.verify()).toMatchObject({ status: "failed" });
    expect(r.w.product.outputs.map((o) => [o.key, o.kind]).sort()).toEqual(links.map((o) => [o.key, "text"]).sort());
  });
});

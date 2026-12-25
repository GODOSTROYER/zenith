/**
 * The hostname proof: provider evidence is a modelled AWS account (mocked SDK clients), the HTTPS half is a real TLS
 * server on loopback with a private certificate authority. Local proof only; nothing here contacts AWS.
 */
import { createHash } from "node:crypto";
import { DescribeRulesCommand, DescribeTargetHealthCommand, type Rule } from "@aws-sdk/client-elastic-load-balancing-v2";
import { ListResourceRecordSetsCommand } from "@aws-sdk/client-route-53";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createReleasePorts } from "@/lib/platform/release";
import { routedTargetGroup } from "@/lib/release-safety/aws/host-proof";
import { judgeHttps, normalizeSerial, requestOverHttps, type HttpsObservation } from "@/lib/release-safety/https-check";
import type { HostProof } from "@/lib/release-safety/serving";
import { L443, TG_API, TG_WEB } from "../../providers/aws/drivers/fixtures/alb";
import { A, B, FakeAwsRelease, HOST, denied, fastTiming } from "./fake-aws";
import { LocalHttps, TestAuthority, opensslOk, type Issued } from "./tls-server";

const LOOPBACK = "127.0.0.1";

describe.skipIf(!opensslOk)("proving a hostname with a real TLS request", () => {
  let authority: TestAuthority;
  let current: Issued;
  let previous: Issued;
  let expired: Issued;
  let otherHost: Issued;
  let server: LocalHttps;
  let aws: FakeAwsRelease;
  let addresses: Record<string, string>;
  let known: string | undefined;

  beforeAll(async () => {
    authority = new TestAuthority();
    previous = authority.issue(HOST);
    current = authority.issue(HOST);
    expired = authority.issue(HOST, { expired: true });
    otherHost = authority.issue("other.acme.io");
    server = await LocalHttps.start(current);
  }, 60_000);
  afterAll(async () => {
    await server?.stop();
    authority?.dispose();
  });
  beforeEach(() => {
    aws = new FakeAwsRelease();
    aws.certificateSerial = current.serial.replace(/(..)(?=.)/g, "$1:").toLowerCase();
    aws.rollTo(aws.define(A));
    addresses = { [HOST]: LOOPBACK, [aws.alb.lb.DNSName!]: LOOPBACK };
    known = undefined;
    server.present(current);
    server.answer = { status: 200, body: "revision A" };
    server.requests.length = 0;
  });
  afterEach(() => aws.restore());

  const prove = (approvedDigest = A): Promise<HostProof> =>
    createReleasePorts({
      aws: {
        timing: fastTiming(),
        https: {
          ca: authority.ca, port: server.port, isAllowedAddress: (a) => a === LOOPBACK, knownResponseDigest: () => known,
          resolve: async (h) => { if (!addresses[h]) throw Object.assign(new Error("no"), { code: "ENOTFOUND" }); return [{ address: addresses[h], family: 4 }]; },
        },
      },
    }).workloads.proveServing(aws.ctx(), { graph: aws.graph, service: aws.web, host: HOST, path: "/healthz", urlPath: "/", approvedDigest });
  const last = (p: HostProof) => p.links.at(-1);

  it("the right revision: every link holds and the request falls inside one unchanged state", async () => {
    const proof = await prove();
    expect(proof).toMatchObject({ verdict: "proven", servedDigest: A, attempts: 1, https: { status: 200, address: LOOPBACK, certificateSerial: normalizeSerial(current.serial), knownResponse: "not_configured" } });
    expect(proof.links.map((l) => l.step)).toEqual(["dns", "load_balancer", "listener", "rule", "tasks", "target_group", "targets", "https"]);
    expect(server.requests).toEqual([{ host: HOST, url: "/healthz" }]);
  });

  it("the wrong revision: a healthy 200 over valid TLS is contradicted by what the tasks report", async () => {
    aws.rollTo(aws.define(B));
    server.answer = { status: 200, body: "revision A", headers: { "x-revision": A } }; // self-reported identity is ignored
    expect(await prove(A)).toMatchObject({ verdict: "contradicted", servedDigest: B });
    expect(last(await prove(A))).toMatchObject({ step: "tasks", code: "different_digest" });
  });

  it("a stale certificate: valid for the host, but not the one attached to the listener", async () => {
    server.present(previous);
    expect(last(await prove())).toMatchObject({ step: "https", verdict: "unproven", code: "not_the_listener_certificate" });
  });

  it.each([["an expired certificate", () => expired], ["a certificate for another host", () => otherHost]])("%s", async (_n, cert) => {
    server.present(cert());
    expect(last(await prove())).toMatchObject({ step: "https", verdict: "contradicted", code: "certificate_invalid" });
  });

  it.each([
    ["another host", "https://elsewhere.example/"],
    ["plain HTTP on the same host", `http://${HOST}/`],
    ["another port", `https://${HOST}:8443/`],
    ["a lookalike host", `https://${HOST}.evil.example/`],
    ["a protocol-relative host", "//elsewhere.example/x"],
  ])("a redirect to %s", async (_n, location) => {
    server.answer = { status: 302, headers: { location }, body: "" };
    expect(last(await prove())).toMatchObject({ verdict: "contradicted", code: "redirects_elsewhere" });
  });

  it("a redirect that stays on the host is an answer from it", async () => {
    server.answer = { status: 302, headers: { location: "/login" }, body: "" };
    expect(await prove()).toMatchObject({ verdict: "proven", https: { status: 302, redirect: "same_host" } });
  });

  it("an error status is contradicted", async () => {
    server.answer = { status: 503, body: "" };
    expect(last(await prove())).toMatchObject({ verdict: "contradicted", code: "error_status" });
  });

  it("an endpoint that is not one of the load balancer's addresses proves nothing, however good its answer", async () => {
    addresses[aws.alb.lb.DNSName!] = "93.184.216.34";
    expect(last(await prove())).toMatchObject({ verdict: "unproven", code: "not_the_load_balancer" });
    delete addresses[HOST];
    expect(last(await prove())).toMatchObject({ verdict: "unproven", code: "unreachable" });
  });

  it("a known response is extra evidence: it can withdraw the proof and never supplies one", async () => {
    known = createHash("sha256").update("revision A").digest("hex");
    expect(await prove()).toMatchObject({ verdict: "proven", https: { knownResponse: "matched" } });
    known = "0".repeat(64);
    expect(last(await prove())).toMatchObject({ verdict: "unproven", code: "unexpected_response" });
    known = createHash("sha256").update("revision A").digest("hex");
    aws.rollTo(aws.define(B));
    expect(await prove(A)).toMatchObject({ verdict: "contradicted" });
  });

  it("a deployment that lands during the request is not proven by it", async () => {
    let reads = 0;
    aws.elb.on(DescribeTargetHealthCommand).callsFake(() => {
      const now = { TargetHealthDescriptions: aws.alb.health[TG_WEB] };
      if (++reads % 2 === 1) aws.rollTo(aws.define(A));
      return now;
    });
    expect(last(await prove())).toMatchObject({ verdict: "unproven", code: "changed_while_checking" });
  });

  it.each<[string, string, () => void]>([
    ["the record points somewhere else", "points_elsewhere", () => void (aws.aliasTarget = "someone-else.us-east-1.elb.amazonaws.com.")],
    ["the record is missing", "record_missing", () => void aws.dns.on(ListResourceRecordSetsCommand).resolves({ ResourceRecordSets: [] })],
    ["the record cannot be read", "record_unreadable", () => void aws.dns.on(ListResourceRecordSetsCommand).rejects(denied())],
    ["the load balancer is not active", "not_active", () => void (aws.alb.lb.State = { Code: "provisioning" })],
    ["there is no HTTPS listener", "no_https_listener", () => void (aws.alb.listeners = aws.alb.listeners.filter((l) => l.Port !== 443))],
    ["the rule forwards to another service", "another_service", () => void (aws.alb.rules[L443][1].Actions = [{ Type: "forward", TargetGroupArn: TG_API }])],
    ["no healthy target", "no_healthy_target", () => aws.alb.health[TG_WEB].forEach((t) => (t.TargetHealth = { State: "initial" }))],
    ["a target that is not one of the tasks", "unknown_target", () => void aws.alb.health[TG_WEB].push({ Target: { Id: "10.9.9.9", Port: 3000 }, TargetHealth: { State: "healthy" } })],
    ["a rollout in progress", "rollout_in_progress", () => void (aws.deployments[0].rolloutState = "IN_PROGRESS")],
    ["unreadable rules", "access_denied", () => void aws.elb.on(DescribeRulesCommand).rejects(denied())],
  ])("sends no request when %s", async (_n, code, arrange) => {
    arrange();
    const proof = await prove();
    expect(proof.verdict).not.toBe("proven");
    expect(last(proof)).toMatchObject({ code });
    expect(server.requests).toHaveLength(0);
  });

  it("with the production address rule, a name that resolves to a private address gets no request", async () => {
    for (const address of [LOOPBACK, "10.0.0.5", "169.254.169.254"]) {
      expect(await requestOverHttps(HOST, "/", { ca: authority.ca, port: server.port, resolve: async () => [{ address, family: 4 }] }), address).toMatchObject({ outcome: "refused" });
    }
    expect(server.requests).toHaveLength(0);
  });

  it("ignores draining targets of the previous deployment", async () => {
    aws.alb.health[TG_WEB].push({ Target: { Id: "10.9.9.9", Port: 3000 }, TargetHealth: { State: "draining" } });
    expect((await prove()).verdict).toBe("proven");
  });
});

describe("listener rules", () => {
  const forward = (arn: string) => [{ Type: "forward" as const, TargetGroupArn: arn }];
  const rule = (Priority: string, host: string | undefined, path: string[] | undefined, over: Partial<Rule> = {}): Rule => ({
    Priority, IsDefault: Priority === "default", Actions: forward(TG_WEB),
    Conditions: [...(host ? [{ Field: "host-header", HostHeaderConfig: { Values: [host] } }] : []), ...(path ? [{ Field: "path-pattern", PathPatternConfig: { Values: path } }] : [])], ...over,
  });
  const code = (rules: Rule[], path = "/") => { const r = routedTargetGroup(rules, HOST, path); return "problem" in r ? r.problem.code : r.targetGroupArn; };

  it("follows priority order, wildcards and the default action", () => {
    const rules = [rule("default", undefined, undefined, { Actions: [{ Type: "fixed-response" }] }), rule("20", "*.acme.io", undefined), rule("3", HOST, ["/api", "/api/*"], { Actions: forward(TG_API) })];
    expect(code(rules)).toBe(TG_WEB);
    expect(code(rules, "/api/x")).toBe(TG_API);
    expect(code(rules.slice(0, 1))).toBe("not_forwarded");
    expect(code([rule("1", "other.acme.io", undefined)])).toBe("not_forwarded");
    expect(code([rule("1", "app-acme.io", undefined)])).toBe("not_forwarded");
  });
  it("does not guess at conditions, rewrites or split traffic", () => {
    expect(code([rule("1", HOST, undefined, { Conditions: [{ Field: "source-ip", SourceIpConfig: { Values: ["10.0.0.0/8"] } }], Actions: forward(TG_API) }), rule("2", HOST, undefined)])).toBe("conditional_rule");
    expect(code([rule("1", HOST, undefined, { Transforms: [{ Type: "url-rewrite" }] } as Partial<Rule>)])).toBe("conditional_rule");
    expect(code([rule("1", HOST, undefined, { Conditions: [{ Field: "host-header", HostHeaderConfig: { RegexValues: [".*"] } as never }] })])).toBe("conditional_rule");
    expect(code([rule("1", HOST, undefined, { Actions: [{ Type: "forward", ForwardConfig: { TargetGroups: [{ TargetGroupArn: TG_WEB, Weight: 1 }, { TargetGroupArn: TG_API, Weight: 1 }] } }] })])).toBe("split_traffic");
    expect(code([rule("1", HOST, undefined, { Actions: [{ Type: "forward", ForwardConfig: { TargetGroups: [{ TargetGroupArn: TG_WEB, Weight: 1 }, { TargetGroupArn: TG_API, Weight: 0 }] } }] })])).toBe(TG_WEB);
    expect(code([rule("1", HOST, undefined, { Actions: [{ Type: "authenticate-oidc" }, ...forward(TG_WEB)] })])).toBe("not_forwarded");
  });
});

describe("judging a response", () => {
  const want = { host: HOST, path: "/", hostAddresses: [LOOPBACK], loadBalancerAddresses: new Set(["1.2.3.4"]), certificateSerials: new Set(["abc"]) };
  const seen: HttpsObservation = { outcome: "responded", address: "1.2.3.4", status: 200, certificateSerial: "abc" };
  it("never proves a refused, unanswered or unidentified response", () => {
    expect(judgeHttps(seen, want).link.verdict).toBe("proven");
    expect(judgeHttps({ outcome: "refused" }, want).link.verdict).toBe("unproven");
    expect(judgeHttps({ outcome: "unreachable", reason: "timeout" }, want).link.verdict).toBe("unproven");
    expect(judgeHttps({ ...seen, certificateSerial: undefined }, want).link.verdict).toBe("unproven");
    expect(judgeHttps({ ...seen, status: 302 }, want).link.verdict).toBe("contradicted");
    expect(judgeHttps({ ...seen, status: 101 }, want).link.verdict).toBe("contradicted");
  });
});

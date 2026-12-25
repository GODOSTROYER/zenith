/** A hostname that also answers on an address outside the load balancer. Modelled AWS account and a loopback TLS server; no cloud. */
import { ListResourceRecordSetsCommand } from "@aws-sdk/client-route-53";
import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { createReleasePorts } from "@/lib/platform/release";
import { A, FakeAwsRelease, HOST, fastTiming } from "./fake-aws";
import { LocalHttps, TestAuthority, opensslOk } from "./tls-server";

const LOOPBACK = "127.0.0.1", ELSEWHERE = "2606:4700::6810:1";

describe.skipIf(!opensslOk)("a hostname with an AAAA record that points somewhere else", () => {
  let authority: TestAuthority, server: LocalHttps, aws: FakeAwsRelease;
  beforeAll(async () => {
    authority = new TestAuthority();
    const cert = authority.issue(HOST);
    server = await LocalHttps.start(cert);
    aws = new FakeAwsRelease();
    aws.certificateSerial = cert.serial.replace(/(..)(?=.)/g, "$1:").toLowerCase();
    aws.rollTo(aws.define(A));
    server.answer = { status: 200, body: "ok" };
  }, 60_000);
  afterAll(async () => { aws?.restore(); await server?.stop(); authority?.dispose(); });

  const prove = (extra: string[], resolved = extra) => {
    aws.dns.on(ListResourceRecordSetsCommand).callsFake(() => ({ ResourceRecordSets: [
      { Name: `${HOST}.`, Type: "A", AliasTarget: { DNSName: aws.aliasTarget, HostedZoneId: "Z35SXDOTRQ7X7K", EvaluateTargetHealth: true } },
      ...extra.map((Value) => ({ Name: `${HOST}.`, Type: "AAAA" as const, TTL: 60, ResourceRecords: [{ Value }] })),
    ] }));
    return check(resolved);
  };
  const check = (resolved: string[]) =>
    createReleasePorts({ aws: { timing: fastTiming(), https: {
      ca: authority.ca, port: server.port, isAllowedAddress: (a) => a === LOOPBACK || a === ELSEWHERE,
      resolve: async (h) => [{ address: LOOPBACK, family: 4 as const }, ...(h === HOST ? resolved.map((address) => ({ address, family: 6 as const })) : [])],
    } } }).workloads.proveServing(aws.ctx(), { graph: aws.graph, service: aws.web, host: HOST, path: "/healthz", urlPath: "/", approvedDigest: A });

  it("is proven without that record", async () => { expect((await prove([])).verdict).toBe("proven"); });
  it("is not proven with it: visitors on IPv6 reach something that was never checked", async () => { expect((await prove([ELSEWHERE])).verdict).not.toBe("proven"); });
  it("is not proven when only the zone lists it, or only the resolver returns it", async () => {
    expect(await prove([ELSEWHERE], [])).toMatchObject({ verdict: "unproven", links: [{ step: "dns", code: "another_record" }] });
    const resolved = await prove([], [ELSEWHERE]);
    expect(resolved.verdict).toBe("unproven");
    expect(resolved.links.at(-1)).toMatchObject({ step: "https", code: "another_address" });
  });
  it("is proven with an AAAA alias of the same load balancer", async () => {
    await prove([]);
    aws.dns.on(ListResourceRecordSetsCommand).callsFake(() => ({ ResourceRecordSets: ["A", "AAAA"].map((Type) => ({ Name: `${HOST}.`, Type, AliasTarget: { DNSName: `${Type === "A" ? "" : "dualstack."}${aws.aliasTarget}`, HostedZoneId: "Z35SXDOTRQ7X7K", EvaluateTargetHealth: true } })) }));
    expect((await check([])).verdict).toBe("proven");
  });
});

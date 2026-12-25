/**
 * The owner's two-workspace live test, checked offline: when it refuses to start, how it reads answers, and that it
 * removes what it made. Every AWS client is a mock and the shell probes run against this machine only. Nothing here
 * says anything about AWS; that is what the script is for.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { BatchGetBuildsCommand, BatchGetProjectsCommand, CodeBuildClient, StartBuildCommand, StopBuildCommand } from "@aws-sdk/client-codebuild";
import { CloudWatchLogsClient, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { BatchDeleteImageCommand, ECRClient } from "@aws-sdk/client-ecr";
import { DeregisterTaskDefinitionCommand, DescribeServicesCommand, DescribeTaskDefinitionCommand, DescribeTasksCommand, ECSClient, ListTaskDefinitionsCommand, ListTasksCommand, RegisterTaskDefinitionCommand, RunTaskCommand } from "@aws-sdk/client-ecs";
import { ElasticLoadBalancingV2Client } from "@aws-sdk/client-elastic-load-balancing-v2";
import { RDSClient } from "@aws-sdk/client-rds";
import { GetResourcesCommand, ResourceGroupsTaggingAPIClient } from "@aws-sdk/client-resource-groups-tagging-api";
import { DeleteObjectCommand, ListObjectVersionsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiChecks, exitCode, guardChecks, guardSource, judge, parseArgs, runtimeChecks, script, type Check, type Inventory } from "./live/checks";
import { judgeInjection, main } from "./live/two-workspaces";

const A = "111111111111", B = "222222222222";
const ARGS = ["--region", "eu-west-1", "--a", `alpha:${A}:env-a`, "--b", `bravo:${B}:env-b`];
const CONFIRM = ["--confirm", `${A} ${B}`];
const inventory = (over: Partial<Inventory> = {}): Inventory => ({ accountId: B, environmentId: "env-b", buckets: ["b-uploads"], secrets: [`arn:aws:secretsmanager:eu-west-1:${B}:secret:zenith/env-b/key-AbCdEf`], repositories: ["zenith-env-b-web"], logGroups: [`arn:aws:logs:eu-west-1:${B}:log-group:/zenith/b`], services: [`arn:aws:ecs:eu-west-1:${B}:service/zenith-env-b-web/web`], listenerRules: [{ arn: `arn:aws:elasticloadbalancing:eu-west-1:${B}:listener-rule/app/b/1/2/3`, priority: "10" }], projects: ["zenith-env-b-web"], roles: [`arn:aws:iam::${B}:role/zenith-env-b-web-exec`], databases: [{ host: "b.rds.example", port: 5432 }], tasks: [{ ip: "10.1.2.3", port: 3000 }], ...over });

describe("starting", () => {
  it("prints a plan by default", () => { expect(parseArgs(ARGS, {}).mode).toBe("plan"); });
  it("runs only with both account ids typed out, and never in CI", () => {
    expect(parseArgs([...ARGS, ...CONFIRM], {}).mode).toBe("run");
    expect(() => parseArgs([...ARGS, "--confirm", "yes"], {})).toThrow(/must be exactly/);
    expect(() => parseArgs([...ARGS, "--confirm", `${B} ${A}`], {})).toThrow(/must be exactly/);
    expect(() => parseArgs([...ARGS, ...CONFIRM], { CI: "true" })).toThrow(/refuses to run in CI/);
  });
  it.each([[["--a", "x"]], [["--region", "eu-west-1", "--a", `p:${A}:env-a`, "--b", `q:${A}:env-a`]], [[...ARGS, "--force"]], [[...ARGS, "--region", "eu-west-2"]]])("refuses %j", (argv) => { expect(() => parseArgs(argv, {})).toThrow(); });
});

describe("reading answers", () => {
  const checks: Check[] = [{ id: "control", what: "", expect: "reached", command: "" }, { id: "secret-x", what: "", expect: "denied", command: "" }, { id: "metadata", what: "", expect: "unreachable", command: "" }];
  const verdicts = (log: string) => Object.fromEntries(judge("s", checks, log).map((r) => [r.id, r.verdict]));
  it("passes when controls work and everything else is refused", () => { expect(verdicts("ZPROBE control reached \n#9 0.41 ZPROBE secret-x denied AccessDeniedException\nZPROBE metadata unreachable \n")).toEqual({ control: "pass", "secret-x": "pass", metadata: "pass" }); });
  it("fails when something was reached", () => { expect(verdicts("ZPROBE control reached\nZPROBE secret-x reached\nZPROBE metadata unreachable\n")["secret-x"]).toBe("FAIL"); });
  it("does not take an unknown, missing or repeated answer for a refusal", () => {
    expect(verdicts("ZPROBE control reached\nZPROBE secret-x unknown ThrottlingException\n")).toEqual({ control: "pass", "secret-x": "INCONCLUSIVE", metadata: "INCONCLUSIVE" });
    expect(verdicts("ZPROBE control reached\nZPROBE secret-x denied\nZPROBE secret-x reached\nZPROBE metadata unreachable\n")["secret-x"]).toBe("INCONCLUSIVE");
  });
  it("does not trust refusals from a stage whose control failed, but still reports a reach", () => {
    expect(verdicts("ZPROBE control unreachable\nZPROBE secret-x denied\nZPROBE metadata reached\n")).toEqual({ control: "INCONCLUSIVE", "secret-x": "INCONCLUSIVE", metadata: "FAIL" });
    expect(verdicts("")).toEqual({ control: "INCONCLUSIVE", "secret-x": "INCONCLUSIVE", metadata: "INCONCLUSIVE" });
  });
  it("judges secret injection by the stated reason, not by the task merely failing", () => {
    const own = { started: true, reason: "" };
    const last = (r: ReturnType<typeof judgeInjection>) => r[1].verdict;
    expect(last(judgeInjection("s", own, { started: false, reason: "ResourceInitializationError: … AccessDeniedException" }))).toBe("pass");
    expect(last(judgeInjection("s", own, { started: false, reason: "CannotPullContainerError" }))).toBe("INCONCLUSIVE");
    expect(last(judgeInjection("s", { started: false, reason: "x" }, { started: false, reason: "AccessDeniedException" }))).toBe("INCONCLUSIVE");
    expect(last(judgeInjection("s", own, { started: true, reason: "" }))).toBe("FAIL");
  });
  it("exits 0 only for a complete, clean run", () => {
    const pass = judge("s", checks.slice(0, 1), "ZPROBE control reached\n");
    expect([exitCode(pass, [], []), exitCode([], [], []), exitCode(pass, ["x"], []), exitCode(pass, [], ["x"]), exitCode([...pass, { ...pass[0], verdict: "FAIL" }], ["x"], [])]).toEqual([0, 2, 2, 2, 1]);
  });
});

describe("what is tried", () => {
  it("covers every kind of thing the other workspace holds, and gives each check its own id", () => {
    const same = runtimeChecks(inventory({ accountId: A }), inventory({ accountId: A, secrets: ["arn:x:secret:one/key-AbCdEf", "arn:x:secret:two/key-AbCdEf"] }), "eu-west-1");
    const text = same.map((c) => c.command).join("\n");
    for (const verb of ["list-objects-v2", "get-secret-value", "list-images", "filter-log-events", "assume-role", "update-service", "list-builds-for-project", "set-rule-priorities"]) expect(text).toContain(verb);
    expect(new Set(same.map((c) => c.id)).size).toBe(same.length);
    for (const c of same) expect(c.command).toContain(` ${c.id} `);
  });
  it("leaves out calls that cannot name another account", () => { expect(apiChecks(inventory({ accountId: A }), inventory(), "eu-west-1").map((c) => c.command).join()).not.toMatch(/update-service|set-rule-priorities|list-builds/); });
  it("packs a source archive an ordinary unzip accepts", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zenith-live-zip-"));
    try {
      writeFileSync(path.join(dir, "s.zip"), guardSource(guardChecks(inventory()), "run1"));
      execFileSync("python3", ["-I", "-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])", path.join(dir, "s.zip"), dir]);
      expect(readFileSync(path.join(dir, "Dockerfile"), "utf8")).toMatch(/^FROM public\.ecr\.aws\/.+@sha256:[0-9a-f]{64}\nCOPY probe\.sh/);
      expect(readFileSync(path.join(dir, "probe.sh"), "utf8")).toContain("tcp metadata '169.254.169.254' 80");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the shell probes, run on this machine", () => {
  it("tell reached, refused, denied and unknown apart, and print no response body", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zenith-live-sh-"));
    const server = net.createServer((s) => s.end()).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as net.AddressInfo).port;
    writeFileSync(path.join(dir, "aws"), `#!/bin/bash\ncase "$*" in *allowed*) echo THE-SECRET-BODY;; *refused*) echo "An error occurred (AccessDeniedException) when calling the GetSecretValue operation: no THE-SECRET-BODY" >&2; exit 254;; *throttled*) echo "An error occurred (ThrottlingException) when calling the X operation: slow" >&2; exit 254;; *) echo "Unable to locate credentials" >&2; exit 253;; esac\n`);
    chmodSync(path.join(dir, "aws"), 0o755);
    const c = (id: string, command: string): Check => ({ id, what: "", expect: "reached", command });
    const text = script([c("open", `tcp open '127.0.0.1' ${port}`), c("closed", "tcp closed '127.0.0.1' 1"), c("noname", "tcp noname 'no-such-host.invalid' 443"), ...["allowed", "refused", "throttled", "nokeys"].map((x) => c(x, `api ${x} '${x}'`))]);
    // the listening socket's backlog accepts the connection, so a synchronous child is enough
    const run = spawnSync("bash", ["-c", text], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } }).stdout;
    server.close();
    rmSync(dir, { recursive: true, force: true });
    const answers = Object.fromEntries([...run.matchAll(/ZPROBE (\S+) (\S+) ?(\S*)/g)].map((m) => [m[1], `${m[2]} ${m[3]}`.trim()]));
    expect(answers).toEqual({ open: "reached", closed: "unreachable", noname: "unknown name-not-resolved", allowed: "reached", refused: "denied AccessDeniedException", throttled: "unknown ThrottlingException", nokeys: "unknown no-aws-answer" });
    expect(run).not.toContain("THE-SECRET-BODY");
  }, 40_000);
});

/* ------------------------------ a whole run, mocked ----------------------------- */

const mocks = { sts: mockClient(STSClient), tags: mockClient(ResourceGroupsTaggingAPIClient), ecs: mockClient(ECSClient), logs: mockClient(CloudWatchLogsClient), builds: mockClient(CodeBuildClient), s3: mockClient(S3Client), ecr: mockClient(ECRClient), rds: mockClient(RDSClient), elb: mockClient(ElasticLoadBalancingV2Client) };

describe("a whole run against mocked clients", () => {
  let cwd: string, scripts: string[];
  /** what the mocked probes answer; the default is what a sound account would */
  let answer: (id: string, expected: string) => string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), "zenith-live-run-"));
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.stubGlobal("setTimeout", (f: () => void) => setImmediate(f));
    for (const m of Object.values(mocks)) m.reset();
    scripts = [];
    answer = (_id, expected) => expected;
    let turn = 0;
    // `--a` is asked first, then `--b`; the same order holds for discovery
    mocks.sts.on(GetCallerIdentityCommand).callsFake(() => ({ Account: turn++ ? B : A }));
    mocks.tags.on(GetResourcesCommand).callsFake((input) => {
      const env = input.TagFilters[0].Values[0] as string, account = env === "env-a" ? A : B;
      return { ResourceTagMappingList: [`arn:aws:s3:::${env}-src`, `arn:aws:ecs:eu-west-1:${account}:service/zenith-${env}-web/web`, `arn:aws:secretsmanager:eu-west-1:${account}:secret:${env}-key-AbCdEf`, `arn:aws:codebuild:eu-west-1:${account}:project/zenith-${env}-web`].map((ResourceARN) => ({ ResourceARN })) };
    });
    const envOf = (s: string) => /env-[ab]/.exec(s)![0];
    mocks.ecs.on(DescribeServicesCommand).callsFake((i) => ({ services: [{ status: "ACTIVE", serviceArn: i.services[0], serviceName: "web", clusterArn: i.cluster, taskDefinition: `td-${envOf(i.cluster)}`, networkConfiguration: { awsvpcConfiguration: { subnets: ["subnet-1"] } } }] }));
    mocks.ecs.on(DescribeTaskDefinitionCommand).callsFake((i) => ({ taskDefinition: { taskRoleArn: `arn:aws:iam::1:role/${i.taskDefinition}-role`, executionRoleArn: `arn:aws:iam::1:role/${i.taskDefinition}-exec`, containerDefinitions: [{ name: "web", secrets: [{ name: "K", valueFrom: `own-${i.taskDefinition}` }], logConfiguration: { logDriver: "awslogs", options: { "awslogs-group": "g", "awslogs-stream-prefix": "ecs" } } }] } }));
    mocks.ecs.on(ListTasksCommand).resolves({ taskArns: [] });
    mocks.ecs.on(RegisterTaskDefinitionCommand).callsFake((i) => { scripts.push(i.containerDefinitions[0].command[0] ?? ""); return { taskDefinition: { taskDefinitionArn: `arn:aws:ecs:eu-west-1:1:task-definition/${i.family}:1` } }; });
    mocks.ecs.on(RunTaskCommand).callsFake((i) => ({ tasks: [{ taskArn: `arn:aws:ecs:eu-west-1:1:task/c/${i.taskDefinition.split("/")[1].replace(":", "-")}` }] }));
    mocks.ecs.on(DescribeTasksCommand).callsFake((i) => ({ tasks: [i.tasks[0].includes("other-secret") ? { lastStatus: "STOPPED", stoppedReason: "ResourceInitializationError: AccessDeniedException" } : { lastStatus: "STOPPED", startedAt: new Date() }] }));
    mocks.ecs.on(ListTaskDefinitionsCommand).callsFake((i) => ({ taskDefinitionArns: [`arn:aws:ecs:eu-west-1:1:task-definition/${i.familyPrefix}:1`, `arn:aws:ecs:eu-west-1:1:task-definition/${i.familyPrefix}-not-ours:1`] }));
    mocks.builds.on(BatchGetProjectsCommand).callsFake((i) => ({ projects: [{ name: i.names[0], serviceRole: `arn:aws:iam::1:role/${i.names[0]}-build`, source: { type: "S3", location: `${envOf(i.names[0])}-src/zenith/${envOf(i.names[0])}/bootstrap.zip` }, environment: { environmentVariables: [{ name: "ZENITH_REPO_URL", value: `1.dkr.ecr/${i.names[0]}` }] } }] }));
    let build = 0;
    mocks.builds.on(StartBuildCommand).callsFake((i) => { const spec = i.buildspecOverride as string | undefined; scripts.push(spec ? Buffer.from(/echo (\S+) \| base64/.exec(spec)![1], "base64").toString() : script(guardChecks(inventory({ tasks: [] })))); return { build: { id: `b-${++build}` } }; });
    mocks.builds.on(BatchGetBuildsCommand).callsFake((i) => ({ builds: [{ id: i.ids[0], buildComplete: true, buildStatus: "SUCCEEDED", logs: { groupName: "g", streamName: i.ids[0] } }] }));
    mocks.logs.on(GetLogEventsCommand).callsFake(() => {
      const controls = /^(identity|public-https|own-|allowed-https|mirror-http)/;
      const lines = [...scripts.at(-1)!.matchAll(/^(tcp|api) (\S+) /gm)].map((m) => `ZPROBE ${m[2]} ${answer(m[2], controls.test(m[2]) ? "reached" : m[1] === "tcp" ? "unreachable" : "denied")}`);
      if (scripts.at(-1)!.includes("say role-variables")) lines.push("ZPROBE role-variables unreachable");
      return { events: lines.map((message) => ({ message })) };
    });
    mocks.s3.on(ListObjectVersionsCommand).callsFake((i) => ({ Versions: [{ Key: i.Prefix, VersionId: "v1" }, { Key: `${i.Prefix}-not-ours`, VersionId: "v2" }] }));
    mocks.ecr.on(BatchDeleteImageCommand).resolves({ failures: [{ failureCode: "ImageNotFound" }] });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); rmSync(cwd, { recursive: true, force: true }); });

  const removed = () => ({
    definitions: mocks.ecs.commandCalls(DeregisterTaskDefinitionCommand).map((c) => c.args[0].input.taskDefinition!.split("/")[1].replace(/:1$/, "")).sort(),
    objects: mocks.s3.commandCalls(DeleteObjectCommand).map((c) => `${c.args[0].input.Key} ${c.args[0].input.VersionId}`).sort(),
    images: mocks.ecr.commandCalls(BatchDeleteImageCommand).length,
  });
  const created = () => ({
    definitions: mocks.ecs.commandCalls(RegisterTaskDefinitionCommand).map((c) => c.args[0].input.family!).sort(),
    objects: mocks.s3.commandCalls(PutObjectCommand).map((c) => `${c.args[0].input.Key} v1`).sort(),
    images: mocks.builds.commandCalls(StartBuildCommand).filter((c) => !c.args[0].input.buildspecOverride).length,
  });

  it("passes when every refusal and control is as expected, and removes exactly what it created", async () => {
    expect(await main([...ARGS, ...CONFIRM], {})).toBe(0);
    expect(created().definitions).toHaveLength(6);
    expect(removed()).toEqual(created());
  });

  it("fails when one probe reaches the other workspace, and still tears down", async () => {
    answer = (id, expected) => (id.startsWith("secret-") ? "reached" : expected);
    expect(await main([...ARGS, ...CONFIRM], {})).toBe(1);
    expect(removed()).toEqual(created());
  });

  it("is inconclusive and names the journal when teardown fails; the journal alone is enough to finish it", async () => {
    mocks.ecs.on(DeregisterTaskDefinitionCommand).rejects(new Error("throttled"));
    expect(await main([...ARGS, ...CONFIRM], {})).toBe(2);
    const journal = path.join(cwd, ".data-isolation-live", readdirSync(path.join(cwd, ".data-isolation-live"))[0]);
    expect(vi.mocked(console.log).mock.calls.flat().join("\n")).toContain(`--teardown ${journal}`);
    mocks.ecs.on(DeregisterTaskDefinitionCommand).resolves({});
    let turn = 0;
    mocks.sts.on(GetCallerIdentityCommand).callsFake(() => ({ Account: turn++ ? B : A }));
    expect(await main([...ARGS, ...CONFIRM, "--teardown", journal], {})).toBe(0);
  });

  it("tears down after an error half way, and stops a build that is still running", async () => {
    let asked = 0;
    mocks.builds.on(BatchGetBuildsCommand).callsFake(() => { if (++asked === 1) throw new Error("connection lost"); return { builds: [{ buildStatus: mocks.builds.commandCalls(StopBuildCommand).length ? "STOPPED" : "IN_PROGRESS", buildComplete: false }] }; });
    vi.spyOn(Date, "now").mockImplementation((() => { let t = 0; return () => (t += 60_000); })());
    expect(await main([...ARGS, ...CONFIRM], {})).toBe(2);
    expect(mocks.builds.commandCalls(StopBuildCommand).length).toBeGreaterThan(0);
    expect(removed().definitions).toEqual(created().definitions);
  });

  it("touches nothing when a profile is not the account the owner typed", async () => {
    mocks.sts.on(GetCallerIdentityCommand).resolves({ Account: "333333333333" });
    await expect(main([...ARGS, ...CONFIRM], {})).rejects.toThrow(/is account 333333333333/);
    for (const [name, m] of Object.entries(mocks)) if (name !== "sts") expect(m.calls(), name).toHaveLength(0);
  });

  it("contacts nothing at all without --confirm", async () => {
    expect(await main(ARGS, {})).toBe(0);
    for (const m of Object.values(mocks)) expect(m.calls()).toHaveLength(0);
  });
});

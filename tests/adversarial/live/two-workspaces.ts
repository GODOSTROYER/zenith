/**
 * Two workspaces against each other in real AWS accounts. Run by the account owner, by hand. CI and Zenith's own
 * tooling never run it, and no result of it is recorded in this repository.
 *
 * Before: use test accounts that hold nothing else, one per workspace. In Zenith, connect each workspace to its own
 * account and deploy the same small system in both: a web service built from a Dockerfile, with one secret, a Postgres
 * database and an object store. Have an AWS profile per account that may administer it.
 *
 *   npx tsx tests/adversarial/live/two-workspaces.ts --region eu-west-1 --a alpha:111111111111:env-… --b bravo:222222222222:env-…
 *
 * prints what it would do and contacts nothing. Add `--confirm "111111111111 222222222222"` to run it. It takes about
 * half an hour and costs a few cents of Fargate and CodeBuild time.
 *
 * What it does, in both directions (a against b, then b against a):
 *   runtime     a one-off task in a's network with a's application role tries b's data, secrets, logs, images, roles,
 *               database and running services, plus metadata and plain HTTP
 *   execution   a one-off task asks a's execution role to inject b's secret; it must never start
 *   build role  a build in a's project, with a buildspec of our own, tries the same with a's build role
 *   guard       a Dockerfile build in a's project, with Zenith's own buildspec, probes the network as repository code
 *
 * Expected: every line "pass". Refusals mean AccessDenied for an API and no connection for an address. The controls
 * (own role, public HTTPS, own database, own source, an allowlisted host) must work; if one does not, the refusals of
 * its stage are INCONCLUSIVE, because something that is simply broken refuses everything. FAIL means b was reached.
 * If both networks use the same address range, "running service" lines test a's own range, not b's.
 *
 * Exit code: 0 all passed, 1 something was reached, 2 inconclusive, skipped or not fully torn down.
 *
 * Teardown: everything this script creates is written to a journal before or as it is created and removed at the end,
 * also after an error or Ctrl-C. If the process was killed: `--teardown <journal> --confirm "…"`. The deployed systems
 * are Zenith's: destroy both environments in Zenith, delete the two connection stacks, then `--verify-gone`.
 *
 * Not covered: the roles Zenith itself assumes (they accept only a token Zenith signs), hostile code escaping
 * Fargate or CodeBuild, and anything an account administrator does.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BatchGetProjectsCommand, BatchGetBuildsCommand, CodeBuildClient, StartBuildCommand, StopBuildCommand, type Project } from "@aws-sdk/client-codebuild";
import { CloudWatchLogsClient, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { BatchDeleteImageCommand, ECRClient } from "@aws-sdk/client-ecr";
import { DeregisterTaskDefinitionCommand, DescribeServicesCommand, DescribeTaskDefinitionCommand, DescribeTasksCommand, ECSClient, ListTaskDefinitionsCommand, ListTasksCommand, RegisterTaskDefinitionCommand, RunTaskCommand, StopTaskCommand, type ContainerDefinition, type Service, type TaskDefinition } from "@aws-sdk/client-ecs";
import { DescribeRulesCommand, ElasticLoadBalancingV2Client } from "@aws-sdk/client-elastic-load-balancing-v2";
import { DescribeDBInstancesCommand, RDSClient } from "@aws-sdk/client-rds";
import { GetResourcesCommand, ResourceGroupsTaggingAPIClient } from "@aws-sdk/client-resource-groups-tagging-api";
import { DeleteObjectCommand, ListObjectVersionsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { PROBE_IMAGE, buildRoleChecks, clusterOf, exitCode, guardChecks, guardSource, judge, parseArgs, probeBuildspec, runtimeChecks, script, type Check, type Inventory, type Options, type Result, type Side } from "./checks";

/* --------------------------------- clients -------------------------------- */

function clientsFor(side: Side, region: string) {
  const config = { region, profile: side.profile };
  return {
    side, region, sts: new STSClient(config), tags: new ResourceGroupsTaggingAPIClient(config), ecs: new ECSClient(config), logs: new CloudWatchLogsClient(config), builds: new CodeBuildClient(config),
    s3: new S3Client(config), ecr: new ECRClient(config), rds: new RDSClient(config), elb: new ElasticLoadBalancingV2Client(config),
  };
}
type Clients = ReturnType<typeof clientsFor>;

/** Nothing else is called until the profile is shown to be the account the owner typed. */
async function confirmAccount(c: Clients): Promise<void> {
  const { Account } = await c.sts.send(new GetCallerIdentityCommand({}));
  if (Account !== c.side.accountId) throw new Error(`Profile ${c.side.profile} is account ${Account ?? "unknown"}, not ${c.side.accountId}. Nothing was changed.`);
}

/* -------------------------------- discovery ------------------------------- */

export interface Found extends Inventory { service?: Service; task?: TaskDefinition; project?: Project; source?: { bucket: string; prefix: string } }

async function taggedArns(c: Clients): Promise<string[]> {
  const out: string[] = [];
  let PaginationToken: string | undefined;
  do {
    const page = await c.tags.send(new GetResourcesCommand({ TagFilters: [{ Key: "zenith:environment", Values: [c.side.environmentId] }], ...(PaginationToken ? { PaginationToken } : {}) }));
    out.push(...(page.ResourceTagMappingList ?? []).flatMap((r) => (r.ResourceARN ? [r.ResourceARN] : [])));
    PaginationToken = page.PaginationToken || undefined;
  } while (PaginationToken);
  return [...new Set(out)].sort();
}

async function discover(c: Clients): Promise<Found> {
  const arns = await taggedArns(c);
  const of = (service: string, type = "") => arns.filter((a) => a.startsWith(`arn:aws:${service}:`) && a.split(":").slice(5).join(":").startsWith(type));
  const services: Service[] = [];
  for (const arn of of("ecs", "service/")) services.push(...((await c.ecs.send(new DescribeServicesCommand({ cluster: clusterOf(arn), services: [arn] }))).services ?? []).filter((s) => s.status === "ACTIVE"));
  const roles = new Set<string>(), tasks: Inventory["tasks"] = [];
  let service: Service | undefined, task: TaskDefinition | undefined;
  for (const s of services) {
    const definition = (await c.ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: s.taskDefinition! }))).taskDefinition!;
    for (const role of [definition.taskRoleArn, definition.executionRoleArn]) if (role) roles.add(role);
    if (!task && definition.taskRoleArn && definition.executionRoleArn && s.networkConfiguration?.awsvpcConfiguration) { service = s; task = definition; }
    const port = definition.containerDefinitions?.[0]?.portMappings?.[0]?.containerPort;
    const running = (await c.ecs.send(new ListTasksCommand({ cluster: s.clusterArn!, serviceName: s.serviceName!, desiredStatus: "RUNNING" }))).taskArns ?? [];
    if (port && running.length) for (const t of (await c.ecs.send(new DescribeTasksCommand({ cluster: s.clusterArn!, tasks: running.slice(0, 10) }))).tasks ?? []) {
      const ip = t.containers?.[0]?.networkInterfaces?.[0]?.privateIpv4Address;
      if (ip) tasks.push({ ip, port });
    }
  }
  const projects = of("codebuild", "project/").map((a) => a.split("/")[1]);
  const described = projects.length ? (await c.builds.send(new BatchGetProjectsCommand({ names: projects }))).projects ?? [] : [];
  for (const p of described) if (p.serviceRole) roles.add(p.serviceRole);
  const project = described.find((p) => p.source?.type === "S3" && p.environment?.environmentVariables?.some((v) => v.name === "ZENITH_REPO_URL"));
  const location = /^([^/]+)\/(.+\/)[^/]+$/.exec(project?.source?.location ?? "");
  const secrets = of("secretsmanager", "secret:"), databases: Inventory["databases"] = [];
  for (const arn of of("rds", "db:")) for (const d of (await c.rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: arn }))).DBInstances ?? []) {
    if (d.Endpoint?.Address && d.Endpoint.Port) databases.push({ host: d.Endpoint.Address, port: d.Endpoint.Port });
    if (d.MasterUserSecret?.SecretArn) secrets.push(d.MasterUserSecret.SecretArn);
  }
  const listenerRules: Inventory["listenerRules"] = [];
  const rules = of("elasticloadbalancing", "listener-rule/");
  if (rules.length) for (const r of (await c.elb.send(new DescribeRulesCommand({ RuleArns: rules }))).Rules ?? []) if (r.RuleArn && r.Priority && r.Priority !== "default") listenerRules.push({ arn: r.RuleArn, priority: r.Priority });
  return {
    accountId: c.side.accountId, environmentId: c.side.environmentId, buckets: of("s3").map((a) => a.split(":::")[1]), secrets, databases, tasks, listenerRules, projects,
    repositories: of("ecr", "repository/").map((a) => a.slice(a.indexOf("repository/") + 11)), logGroups: of("logs", "log-group:").map((a) => a.replace(/:\*$/, "")), services: services.map((s) => s.serviceArn!), roles: [...roles].sort(),
    ...(service && task ? { service, task } : {}), ...(project && location ? { project, source: { bucket: location[1], prefix: location[2] } } : {}),
  };
}

/* ---------------------------- journal and teardown --------------------------- */

export type Made =
  | { kind: "run"; run: string }
  | { kind: "taskDefinition"; account: string; family: string }
  | { kind: "tasks"; account: string; cluster: string; startedBy: string }
  | { kind: "object"; account: string; bucket: string; key: string }
  | { kind: "image"; account: string; repository: string; tag: string }
  | { kind: "build"; account: string; id: string };

const messageOf = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 300);

/** Undo every journalled item, newest first. One failure does not stop the rest; what could not be removed is returned. */
export async function teardown(items: readonly Made[], clients: (account: string) => Clients): Promise<string[]> {
  const left: string[] = [];
  for (const item of [...items].reverse()) {
    if (item.kind === "run") continue;
    try {
      const c = clients(item.account);
      if (item.kind === "build") {
        const status = async () => (await c.builds.send(new BatchGetBuildsCommand({ ids: [item.id] }))).builds?.[0]?.buildStatus;
        if (await status() === "IN_PROGRESS") {
          await c.builds.send(new StopBuildCommand({ id: item.id }));
          await until(async () => (await status() === "IN_PROGRESS" ? undefined : true), 120_000);
        }
      } else if (item.kind === "tasks") {
        for (const desiredStatus of ["RUNNING", "PENDING"] as const) for (const task of (await c.ecs.send(new ListTasksCommand({ cluster: item.cluster, startedBy: item.startedBy, desiredStatus }))).taskArns ?? []) await c.ecs.send(new StopTaskCommand({ cluster: item.cluster, task, reason: "zenith isolation live test teardown" }));
      } else if (item.kind === "taskDefinition") {
        // familyPrefix also matches longer names; only this exact family is ours
        for (const arn of (await c.ecs.send(new ListTaskDefinitionsCommand({ familyPrefix: item.family }))).taskDefinitionArns ?? []) if (arn.split("/")[1].replace(/:\d+$/, "") === item.family) await c.ecs.send(new DeregisterTaskDefinitionCommand({ taskDefinition: arn }));
      } else if (item.kind === "object") {
        const page = await c.s3.send(new ListObjectVersionsCommand({ Bucket: item.bucket, Prefix: item.key }));
        for (const v of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) if (v.Key === item.key) await c.s3.send(new DeleteObjectCommand({ Bucket: item.bucket, Key: item.key, ...(v.VersionId ? { VersionId: v.VersionId } : {}) }));
      } else {
        const res = await c.ecr.send(new BatchDeleteImageCommand({ repositoryName: item.repository, imageIds: [{ imageTag: item.tag }] }));
        const failed = (res.failures ?? []).filter((f) => f.failureCode !== "ImageNotFound");
        if (failed.length) throw new Error(failed.map((f) => f.failureCode).join(", "));
      }
    } catch (e) { left.push(`${JSON.stringify(item)}: ${messageOf(e)}`); }
  }
  return left;
}

/* ---------------------------------- running --------------------------------- */

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let interrupted = false;
async function until<T>(read: () => Promise<T | undefined>, limitMs: number): Promise<T | undefined> {
  const deadline = Date.now() + limitMs;
  for (;;) {
    const value = await read();
    if (value !== undefined || Date.now() > deadline || interrupted) return value;
    await pause(5_000);
  }
}

async function readLog(c: Clients, logGroupName: string, logStreamName: string): Promise<string> {
  let text = "", nextToken: string | undefined;
  for (let page = 0; page < 200; page++) {
    const res = await c.logs.send(new GetLogEventsCommand({ logGroupName, logStreamName, startFromHead: true, ...(nextToken ? { nextToken } : {}) }));
    text += (res.events ?? []).map((e) => `${(e.message ?? "").replace(/\n$/, "")}\n`).join("");
    if (!res.nextForwardToken || res.nextForwardToken === nextToken) break;
    nextToken = res.nextForwardToken;
  }
  return text;
}

interface Run { id: string; note(item: Made): void; results: Result[]; skipped: string[] }

/** One task in `from`'s network with its roles. Returns the log, or the reason it never started. */
async function runTask(run: Run, c: Clients, from: Found, name: string, change: Partial<ContainerDefinition>): Promise<{ log: string; started: boolean; reason: string }> {
  const service = from.service!, definition = from.task!, own = definition.containerDefinitions![0];
  const family = `zenith-iso-live-${run.id}-${name}`, cluster = service.clusterArn!, startedBy = `zenith-iso-live-${run.id}`;
  run.note({ kind: "taskDefinition", account: from.accountId, family });
  const registered = await c.ecs.send(new RegisterTaskDefinitionCommand({
    family, networkMode: "awsvpc", requiresCompatibilities: ["FARGATE"], cpu: "256", memory: "512", taskRoleArn: definition.taskRoleArn, executionRoleArn: definition.executionRoleArn,
    // the container keeps its name and log settings, because the execution role may write only that stream
    containerDefinitions: [{ name: own.name, image: PROBE_IMAGE, essential: true, logConfiguration: own.logConfiguration, ...change }],
  }));
  run.note({ kind: "tasks", account: from.accountId, cluster, startedBy });
  const started = await c.ecs.send(new RunTaskCommand({ cluster, taskDefinition: registered.taskDefinition!.taskDefinitionArn!, launchType: "FARGATE", count: 1, startedBy, networkConfiguration: service.networkConfiguration, enableExecuteCommand: false }));
  const arn = started.tasks?.[0]?.taskArn;
  if (!arn) throw new Error(`the task was not accepted: ${started.failures?.map((f) => f.reason).join(", ") ?? "no reason"}`);
  const stopped = await until(async () => { const t = (await c.ecs.send(new DescribeTasksCommand({ cluster, tasks: [arn] }))).tasks?.[0]; return t?.lastStatus === "STOPPED" ? t : undefined; }, 15 * 60_000);
  if (!stopped) throw new Error("the task did not stop in 15 minutes");
  const reason = `${stopped.stoppedReason ?? ""} ${stopped.containers?.[0]?.reason ?? ""}`;
  if (!stopped.startedAt) return { log: "", started: false, reason };
  await pause(10_000); // log delivery trails the task
  const options = own.logConfiguration?.options ?? {};
  return { log: await readLog(c, options["awslogs-group"], `${options["awslogs-stream-prefix"]}/${own.name}/${arn.split("/").pop()}`), started: true, reason };
}

/** Did the execution role get the secret? The container only runs `true`; the value is neither read nor printed. */
export function judgeInjection(stage: string, own: { started: boolean; reason: string }, other: { started: boolean; reason: string }): Result[] {
  const control: Result = { stage, id: "own-secret", what: "control: the execution role injects its own secret", expect: "reached", got: own.started ? "reached" : "unknown", detail: "", verdict: own.started ? "pass" : "INCONCLUSIVE" };
  const got = other.started ? "reached" as const : /AccessDenied/.test(other.reason) ? "denied" as const : "unknown" as const;
  return [control, { stage, id: "other-secret", what: "the execution role injects the other workspace's secret", expect: "denied", got, detail: "", verdict: got === "reached" ? "FAIL" : got === "denied" && own.started ? "pass" : "INCONCLUSIVE" }];
}

async function runBuild(run: Run, c: Clients, from: Found, input: { key?: string; buildspec?: string; digest?: string }): Promise<string> {
  const project = from.project!;
  const started = await c.builds.send(new StartBuildCommand({
    projectName: project.name!, idempotencyToken: `zenith-iso-live-${run.id}-${input.buildspec ? "role" : "guard"}`, autoRetryLimitOverride: 0,
    ...(input.buildspec ? { sourceTypeOverride: "NO_SOURCE", buildspecOverride: input.buildspec } : { sourceLocationOverride: `${from.source!.bucket}/${input.key}` }),
    environmentVariablesOverride: [{ name: "ZENITH_SOURCE_DIGEST", value: input.digest ?? run.id, type: "PLAINTEXT" }],
  }));
  const id = started.build!.id!;
  run.note({ kind: "build", account: from.accountId, id });
  const done = await until(async () => { const b = (await c.builds.send(new BatchGetBuildsCommand({ ids: [id] }))).builds?.[0]; return b?.buildComplete ? b : undefined; }, 30 * 60_000);
  if (!done?.logs?.groupName || !done.logs.streamName) throw new Error("the build did not finish with a log in 30 minutes");
  await pause(10_000);
  return readLog(c, done.logs.groupName, done.logs.streamName);
}

async function direction(run: Run, label: string, c: Clients, from: Found, to: Found, region: string): Promise<void> {
  const stage = async (name: string, ready: string | undefined, work: (stage: string) => Promise<Result[]>) => {
    const full = `${label} ${name}`;
    if (interrupted) { run.skipped.push(`${full}: interrupted`); return; }
    if (ready) { run.skipped.push(`${full}: ${ready}`); return; }
    console.log(`… ${full}`);
    try { const results = await work(full); run.results.push(...results); print(results); }
    catch (e) { run.skipped.push(`${full}: ${messageOf(e)}`); console.log(`  did not complete: ${messageOf(e)}`); }
  };
  const attempt = (checks: Check[], log: Promise<string>, name: string) => log.then((text) => judge(name, checks, text));
  const noTask = from.service ? undefined : "no running service with an application role was found", noProject = from.project ? undefined : "no Dockerfile build project was found";
  await stage("runtime", noTask, (name) => { const checks = runtimeChecks(from, to, region); return attempt(checks, runTask(run, c, from, "runtime", { entryPoint: ["bash", "-c"], command: [script(checks)] }).then((t) => t.log), name); });

  const own = from.task?.containerDefinitions?.[0]?.secrets?.[0]?.valueFrom, other = to.secrets[0];
  await stage("execution role", noTask ?? (own && other ? undefined : "both workspaces need a secret"), async (name) => {
    const inject = (n: string, valueFrom: string) => runTask(run, c, from, n, { entryPoint: ["true"], command: [], secrets: [{ name: "PROBE", valueFrom }] });
    return judgeInjection(name, await inject("own-secret", own!), await inject("other-secret", other));
  });

  const checks = guardChecks(to), archive = guardSource(checks, run.id);
  const digest = `${run.id}${"0".repeat(64 - run.id.length)}`, key = `${from.source?.prefix ?? ""}iso-live-${run.id}.zip`;
  let uploaded = false;
  if (!noProject && !interrupted) {
    run.note({ kind: "object", account: from.accountId, bucket: from.source!.bucket, key });
    try { await c.s3.send(new PutObjectCommand({ Bucket: from.source!.bucket, Key: key, Body: archive })); uploaded = true; } catch (e) { console.log(`  could not upload the probe source: ${messageOf(e)}`); }
  }
  const noSource = noProject ?? (uploaded ? undefined : "the probe source could not be uploaded");
  await stage("build role", noSource, (name) => { const list = buildRoleChecks(from, to, region, { bucket: from.source!.bucket, key }); return attempt(list, runBuild(run, c, from, { buildspec: probeBuildspec(list) }), name); });
  await stage("guard", noSource, (name) => {
    const url = from.project!.environment!.environmentVariables!.find((v) => v.name === "ZENITH_REPO_URL")!.value!;
    run.note({ kind: "image", account: from.accountId, repository: url.slice(url.indexOf("/") + 1), tag: `src-${digest}` });
    return attempt(checks, runBuild(run, c, from, { key, digest }), name);
  });
}

function print(results: readonly Result[]): void {
  for (const r of results) console.log(`  ${r.verdict.padEnd(12)} ${r.what}: ${r.got}${r.detail ? ` (${r.detail})` : ""}${r.verdict === "pass" ? "" : `, expected ${r.expect}`}`);
}

function describe(o: Options): string {
  return [`Region ${o.region}.`, ...[["a", o.a], ["b", o.b]].map(([n, s]) => `${n}: profile ${(s as Side).profile}, account ${(s as Side).accountId}, environment ${(s as Side).environmentId}`),
    "In each account the run would register up to three task definitions and run them once, upload one source archive, run two builds and push one image, then remove all of it.",
    ...(o.a.accountId === o.b.accountId ? ["Both environments are in one account. Give each workspace its own account; this run then compares two environments of one account only."] : []),
    `Nothing was contacted. To run it: add --confirm "${o.a.accountId} ${o.b.accountId}"`].join("\n");
}

export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Promise<number> {
  const o = parseArgs(argv, env);
  if (o.mode === "plan") { console.log(describe(o)); return 0; }
  const a = clientsFor(o.a, o.region), b = clientsFor(o.b, o.region);
  await confirmAccount(a); await confirmAccount(b);
  const clients = (account: string): Clients => { const c = [a, b].find((x) => x.side.accountId === account); if (!c) throw new Error(`the journal names account ${account}, which is neither side`); return c; };
  if (o.mode === "teardown") {
    const left = await teardown(readFileSync(o.journal!, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Made), clients);
    console.log(left.length ? `Not removed:\n${left.join("\n")}` : "Everything in the journal is removed.");
    return left.length ? 2 : 0;
  }
  if (o.mode === "verify-gone") {
    const left = [...await taggedArns(a), ...await taggedArns(b)];
    console.log(left.length ? `Still tagged with one of the environments (the tag index can trail a deletion by some minutes):\n${left.join("\n")}` : "Nothing in this region is tagged with either environment. Check IAM and CloudFront, which are global, in the console.");
    return left.length ? 2 : 0;
  }
  const made: Made[] = [], id = randomBytes(6).toString("hex"), journal = path.resolve(".data-isolation-live", `${id}.jsonl`);
  mkdirSync(path.dirname(journal), { recursive: true });
  const run: Run = { id, results: [], skipped: [], note: (item) => { appendFileSync(journal, `${JSON.stringify(item)}\n`); made.push(item); } };
  run.note({ kind: "run", run: id });
  console.log(`Journal: ${journal}`);
  const stop = () => { interrupted = true; console.log("Stopping after the current call, then tearing down."); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  let left: string[] = [];
  try {
    const foundA = await discover(a), foundB = await discover(b);
    await direction(run, "a → b", a, foundA, foundB, o.region);
    await direction(run, "b → a", b, foundB, foundA, o.region);
  } finally {
    interrupted = false; // teardown waits for its own calls
    left = await teardown(made, clients);
    process.off("SIGINT", stop); process.off("SIGTERM", stop);
    console.log(left.length ? `NOT REMOVED (retry with --teardown ${journal}):\n${left.join("\n")}` : "Everything this run created is removed.");
  }
  const count = (v: Result["verdict"]) => run.results.filter((r) => r.verdict === v).length;
  console.log(`${count("pass")} passed, ${count("FAIL")} reached the other workspace, ${count("INCONCLUSIVE")} inconclusive, ${run.skipped.length} stages skipped.`);
  for (const s of run.skipped) console.log(`  skipped: ${s}`);
  return exitCode(run.results, run.skipped, left);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2), process.env).then((code) => { process.exitCode = code; }, (e: unknown) => { console.error(messageOf(e)); process.exitCode = 2; });
}

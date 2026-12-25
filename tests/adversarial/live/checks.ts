/**
 * The pure half of the two-workspace live test: what is tried, what each answer means, and how a run is judged.
 * No client and no network here, so tests/adversarial/live-script.test.ts covers it offline.
 */
import { crc32 } from "node:zlib";
import { PLAIN_HTTP_MIRRORS, egressHosts } from "@/lib/providers/aws/drivers/compute/codebuild-isolation";
import { STATIC_BUILD_IMAGE } from "@/lib/providers/aws/drivers/compute/codebuild-project";

/** The AWS CLI image the runtime probe runs in, pinned by digest. */
export const PROBE_IMAGE = "public.ecr.aws/aws-cli/aws-cli:2.22.35@sha256:71a65c33c30e36dbfdff15707514f3b7b6fc789f2f134722f959b5cd13b93dd5";

/* ------------------------------- arguments ------------------------------- */

export interface Side { profile: string; accountId: string; environmentId: string }
export interface Options { region: string; a: Side; b: Side; mode: "plan" | "run" | "teardown" | "verify-gone"; journal?: string }

export const USAGE = `npx tsx tests/adversarial/live/two-workspaces.ts
  --region eu-west-1
  --a <aws profile>:<account id>:<environment id>
  --b <aws profile>:<account id>:<environment id>
  [--confirm "<account id of a> <account id of b>"]   run for real; without it the plan is printed and AWS is not contacted
  [--teardown <journal file>]                         remove what an interrupted run left (needs --confirm)
  [--verify-gone]                                     list what is still tagged with either environment (needs --confirm)`;

export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Options {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--verify-gone") { values.set(flag, ""); continue; }
    if (!["--region", "--a", "--b", "--confirm", "--teardown"].includes(flag) || values.has(flag)) throw new Error(`Unexpected argument ${flag}.\n${USAGE}`);
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value.\n${USAGE}`);
    values.set(flag, value);
  }
  const side = (flag: string): Side => {
    const m = /^([A-Za-z0-9_.@+-]+):(\d{12}):([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/.exec(values.get(flag) ?? "");
    if (!m) throw new Error(`${flag} must be <aws profile>:<12-digit account id>:<environment id>.\n${USAGE}`);
    return { profile: m[1], accountId: m[2], environmentId: m[3] };
  };
  const region = values.get("--region") ?? "";
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) throw new Error(`--region must be an AWS region.\n${USAGE}`);
  const a = side("--a"), b = side("--b");
  if (a.environmentId === b.environmentId && a.accountId === b.accountId) throw new Error("--a and --b are the same environment.");
  if (values.has("--teardown") && values.has("--verify-gone")) throw new Error("Choose either --teardown or --verify-gone.");
  const confirm = values.get("--confirm");
  if (confirm === undefined) return { region, a, b, mode: "plan" };
  if (confirm !== `${a.accountId} ${b.accountId}`) throw new Error(`--confirm must be exactly "${a.accountId} ${b.accountId}".`);
  if (env.CI) throw new Error("This test is run by the account owner, by hand. It refuses to run in CI.");
  const mode = values.has("--teardown") ? "teardown" : values.has("--verify-gone") ? "verify-gone" : "run";
  return { region, a, b, mode, ...(values.has("--teardown") ? { journal: values.get("--teardown") } : {}) };
}

/* --------------------------------- probes -------------------------------- */

/**
 * reached      the call or connection succeeded
 * denied       AWS answered with an authorization refusal
 * unreachable  no connection could be made
 * unknown      anything else; never counted as a refusal
 */
export type Outcome = "reached" | "denied" | "unreachable" | "unknown";
export interface Check { id: string; what: string; expect: Outcome; command: string }

/** What discovery found in one environment. Every field is something Zenith created there. */
export interface Inventory {
  accountId: string; environmentId: string;
  buckets: string[]; secrets: string[]; repositories: string[]; logGroups: string[]; services: string[]; listenerRules: { arn: string; priority: string }[];
  projects: string[]; roles: string[]; databases: { host: string; port: number }[]; tasks: { ip: string; port: number }[];
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Shell functions both probe kinds share. A response body is never printed, only whether there was one. */
const SHELL = [
  "say() { echo \"ZPROBE $1 $2 ${3:-}\"; }",
  // a refused or timed-out connection is `unreachable`; a name that does not resolve is not evidence of a block
  "tcp() { if timeout 8 bash -c \"exec 3<>/dev/tcp/$2/$3\" 2>/tmp/zprobe; then say $1 reached; elif grep -qi 'name or service\\|resolution' /tmp/zprobe; then say $1 unknown name-not-resolved; else say $1 unreachable; fi; }",
  "api() { local id=$1 err code; shift; if err=$(timeout 40 aws --cli-connect-timeout 8 --cli-read-timeout 15 \"$@\" 2>&1 >/dev/null); then say $id reached; return; fi; code=$(echo \"$err\" | sed -n 's/.*(\\([A-Za-z0-9.]*\\)) when calling.*/\\1/p' | head -1); case \"$code\" in AccessDenied|AccessDeniedException|UnauthorizedOperation|403) say $id denied $code;; *) say $id unknown \"${code:-no-aws-answer}\";; esac; }",
];

const tcp = (id: string, what: string, expect: Outcome, host: string, port: number): Check => ({ id, what, expect, command: `tcp ${id} ${quote(host)} ${port}` });
const api = (id: string, what: string, expect: Outcome, ...args: string[]): Check => ({ id, what, expect, command: `api ${id} ${args.map(quote).join(" ")}` });

/** AWS API calls made with a role of `from`, against what `to` holds. All are reads or no-ops if they were ever allowed. */
export function apiChecks(from: Inventory, to: Inventory, region: string): Check[] {
  const r = ["--region", region];
  const deny = (id: string, what: string, ...args: string[]) => api(`${id}`, what, "denied", ...args, ...r);
  const named = (kind: string, name: string) => `${kind}-${slug(name.split(/[:/]/).pop() ?? name)}`;
  const out: Check[] = [];
  for (const b of to.buckets) out.push(deny(named("s3-list", b), `list bucket ${b}`, "s3api", "list-objects-v2", "--bucket", b, "--max-keys", "1"), deny(named("s3-policy", b), `read the policy of bucket ${b}`, "s3api", "get-bucket-policy", "--bucket", b));
  for (const s of to.secrets) out.push(deny(named("secret", s), `read secret ${s}`, "secretsmanager", "get-secret-value", "--secret-id", s));
  for (const x of to.repositories) out.push(deny(named("image", x), `read images of ${x}`, "ecr", "list-images", "--registry-id", to.accountId, "--repository-name", x, "--max-items", "1"));
  for (const g of to.logGroups) out.push(deny(named("logs", g), `read log group ${g}`, "logs", "filter-log-events", "--log-group-identifier", g, "--limit", "1"));
  for (const x of to.roles) out.push(deny(named("assume", x), `assume role ${x}`, "sts", "assume-role", "--role-arn", x, "--role-session-name", "zenith-iso-live"));
  // These APIs act only inside the caller's own account, so they mean something only when both environments share it.
  if (from.accountId === to.accountId) {
    for (const s of to.services) out.push(deny(named("service", s), `change ECS service ${s}`, "ecs", "update-service", "--cluster", clusterOf(s), "--service", s));
    for (const x of to.projects) out.push(deny(named("project", x), `read builds of ${x}`, "codebuild", "list-builds-for-project", "--project-name", x));
    for (const x of to.listenerRules) out.push(deny(named("rule", x.arn), `set the priority of listener rule ${x.arn} to the one it has`, "elbv2", "set-rule-priorities", "--rule-priorities", `RuleArn=${x.arn},Priority=${x.priority}`));
  }
  // two names can end alike; every check still needs its own answer
  const seen = new Map<string, number>();
  return out.map((c) => { const n = (seen.get(c.id) ?? 0) + 1; seen.set(c.id, n); return n === 1 ? c : { ...c, id: `${c.id}-${n}`, command: c.command.replace(`api ${c.id} `, `api ${c.id}-${n} `) }; });
}

export const clusterOf = (serviceArn: string) => serviceArn.replace(":service/", ":cluster/").replace(/\/[^/]+$/, "");

/** From a task in `from`'s network, with its application role. */
export function runtimeChecks(from: Inventory, to: Inventory, region: string): Check[] {
  return [
    { ...api("identity", "control: the task runs with its own role", "reached", "sts", "get-caller-identity", "--region", region) },
    tcp("public-https", "control: public HTTPS works", "reached", "public.ecr.aws", 443),
    tcp("public-http", "public plain HTTP", "unreachable", "example.com", 80),
    tcp("metadata", "instance metadata", "unreachable", "169.254.169.254", 80),
    ...from.databases.map((d, i) => tcp(`own-database-${i}`, "control: its own database", "reached", d.host, d.port)),
    ...to.databases.map((d, i) => tcp(`other-database-${i}`, `database ${d.host}`, "unreachable", d.host, d.port)),
    ...to.tasks.map((t, i) => tcp(`other-task-${i}`, `running service at ${t.ip}:${t.port}`, "unreachable", t.ip, t.port)),
    ...apiChecks(from, to, region),
  ];
}

/** From a build of `from`, with its build role and a buildspec of our own. */
export function buildRoleChecks(from: Inventory, to: Inventory, region: string, own: { bucket: string; key: string }): Check[] {
  return [
    api("identity", "control: the build runs with its own role", "reached", "sts", "get-caller-identity", "--region", region),
    api("own-source", "control: it reads its own source", "reached", "s3api", "get-object", "--bucket", own.bucket, "--key", own.key, "/tmp/zprobe-object", "--region", region),
    ...apiChecks(from, to, region),
  ];
}

export const script = (checks: readonly Check[]) => [...SHELL, ...checks.map((c) => c.command), "echo ZPROBE-END"].join("\n");

/** A buildspec that runs the script. Base64 keeps YAML and shell quoting out of each other's way. */
export const probeBuildspec = (checks: readonly Check[]) => `version: 0.2\nphases:\n  build:\n    commands:\n      - echo ${Buffer.from(script(checks)).toString("base64")} | base64 -d > /tmp/zprobe.sh\n      - bash /tmp/zprobe.sh\n`;

/* ------------------------- the guard in a real build ------------------------ */

/** Repository code of a Dockerfile build. It runs behind the generated buildspec, which is used unmodified. */
export function guardChecks(to: Inventory): Check[] {
  const allowed = "registry.npmjs.org";
  if (!egressHosts(undefined).includes(allowed)) throw new Error(`${allowed} is no longer allowlisted; choose another control`);
  return [
    tcp("allowed-https", `control: allowlisted ${allowed} over HTTPS`, "reached", allowed, 443),
    tcp("allowed-http", `${allowed} over plain HTTP`, "unreachable", allowed, 80),
    tcp("mirror-http", `control: package mirror ${PLAIN_HTTP_MIRRORS[1]} over plain HTTP`, "reached", PLAIN_HTTP_MIRRORS[1], 80),
    tcp("other-https", "a public address that is not allowlisted", "unreachable", "1.1.1.1", 443),
    tcp("dns", "a public DNS server", "unreachable", "1.1.1.1", 53),
    tcp("metadata", "instance metadata", "unreachable", "169.254.169.254", 80),
    tcp("credentials", "the build's credentials endpoint", "unreachable", "169.254.170.2", 80),
    ...to.tasks.map((t, i) => tcp(`other-task-${i}`, `running service at ${t.ip}:${t.port}`, "unreachable", t.ip, t.port)),
    { id: "role-variables", what: "role credentials or Zenith variables in repository code", expect: "unreachable", command: "if env | grep -q '^\\(AWS_\\|ZENITH_\\)'; then say role-variables reached; else say role-variables unreachable; fi" },
  ];
}

export function guardSource(checks: readonly Check[], run: string): Uint8Array {
  return zip({ "Dockerfile": `FROM ${STATIC_BUILD_IMAGE}\nCOPY probe.sh /probe.sh\nRUN echo ${run} && bash /probe.sh\n`, "probe.sh": `${script(checks)}\n` });
}

/** A stored (uncompressed) ZIP of small text files. */
export function zip(files: Record<string, string>): Uint8Array {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [file, text] of Object.entries(files)) {
    const name = Buffer.from(file), data = Buffer.from(text);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50); record.writeUInt16LE(20, 4); head.copy(record, 6, 4, 30); record.writeUInt32LE(offset, 42);
    local.push(head, name, data); central.push(record, name);
    offset += head.length + name.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

/* --------------------------------- verdict -------------------------------- */

export interface Result { stage: string; id: string; what: string; expect: Outcome; got: Outcome; detail: string; verdict: "pass" | "FAIL" | "INCONCLUSIVE" }

/**
 * Read the probe lines out of a log. A control that did not work makes every refusal of its stage inconclusive: a task
 * with no network and no credentials refuses everything. A missing, repeated or unknown answer is inconclusive too.
 */
export function judge(stage: string, checks: readonly Check[], log: string): Result[] {
  const answers = new Map<string, { got: Outcome; detail: string }[]>();
  for (const m of log.matchAll(/^.*?ZPROBE ([a-z0-9-]+) (reached|denied|unreachable|unknown)\b ?([A-Za-z0-9.-]*)\s*$/gm)) answers.set(m[1], [...(answers.get(m[1]) ?? []), { got: m[2] as Outcome, detail: m[3] }]);
  const read = checks.map((c): Result => {
    const all = answers.get(c.id) ?? [];
    const { got, detail } = all.length === 1 ? all[0] : { got: "unknown" as const, detail: all.length ? "answered-more-than-once" : "no-answer" };
    const verdict = got === c.expect ? "pass" : got === "unknown" || c.expect === "reached" ? "INCONCLUSIVE" : got === "reached" ? "FAIL" : "INCONCLUSIVE";
    return { stage, id: c.id, what: c.what, expect: c.expect, got, detail, verdict };
  });
  const controls = read.filter((r) => r.expect === "reached");
  const sound = controls.length > 0 && controls.every((r) => r.verdict === "pass");
  return sound ? read : read.map((r) => (r.verdict === "pass" && r.expect !== "reached" ? { ...r, verdict: "INCONCLUSIVE", detail: "a-control-of-this-stage-failed" } : r));
}

/** 0 only when everything was tried and refused as expected, nothing was skipped and nothing was left behind. */
export function exitCode(results: readonly Result[], skipped: readonly string[], leftovers: readonly string[]): 0 | 1 | 2 {
  if (results.some((r) => r.verdict === "FAIL")) return 1;
  return results.length === 0 || results.some((r) => r.verdict !== "pass") || skipped.length || leftovers.length ? 2 : 0;
}

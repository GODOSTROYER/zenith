import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import type { Deployment, DeploymentEvent, Member, Project, Workspace } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

const dir = tempDataDir("zenith-deployment-journal-");
const file = join(dir, "events.jsonl");
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
const session = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => session.user }));
// This is a journal read test, not a provider, runner or scheduler startup.
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));

const { db, resetDb } = await import("@/lib/db/store");
const { GET } = await import("@/app/api/deployments/[id]/logs/route");
const { GET: events } = await import("@/app/api/deployments/[id]/events/route");
const at = "2026-01-01T00:00:00.000Z";
const lee = { id: "lee", name: "Lee", email: "lee@test.invalid" };
const noa = { id: "noa", name: "Noa", email: "noa@test.invalid" };
const ws = (id: string): Workspace => ({ id, slug: id, name: id, createdAt: at });
const member = (workspaceId: string, user: SessionUser, role: Member["role"]): Member => ({
  workspaceId, role, id: user.id, name: user.name, email: user.email,
});
const project = (id: string, workspaceId: string): Project => ({
  id, workspaceId, slug: id, name: id, createdAt: at, origin: { type: "blank" },
  workingManifest: { version: 1, resources: [], services: [], routes: [], bindings: [] },
});
const deployment = (id: string, projectId: string, executor: Deployment["executor"]): Deployment => ({
  id, projectId, executor, environmentId: "env-" + id, revisionId: "rev-" + id, status: "succeeded", outputs: [],
  steps: [{ id: "step-build", seq: 0, title: "Build artifacts", phase: "release", targetId: "", status: "done" }],
  changeSummary: "synthetic step only", estCostDeltaUsd: 0, actor: { id: lee.id, name: lee.name, type: "user" }, createdAt: at,
});
const log = (seq: number, line: string, overrides: Partial<DeploymentEvent> = {}): DeploymentEvent =>
  ({ deploymentId: "run-a", type: "log", seq, ts: at, stepId: "step-build", stream: "info", line, ...overrides }) as DeploymentEvent;
const write = (logs: unknown[]) => {
  writeFileSync(file, logs.map(s => JSON.stringify(s)).join("\n") + "\n");
};
const call = (id = "run-a", query = "", handler = GET, signal?: AbortSignal) => handler(
  new NextRequest(`http://localhost/api/deployments/${id}/logs${query}`, { signal }),
  { params: Promise.resolve({ id }) },
);

beforeEach(() => {
  resetDb({
    workspaces: [ws("workspace-a"), ws("workspace-b")],
    members: [member("workspace-a", lee, "viewer"), member("workspace-b", noa, "admin")],
    projects: [project("a", "workspace-a"), project("b", "workspace-b")],
    deployments: [deployment("run-a", "a", "workflow"), deployment("run-b", "b", "engine")],
  });
  session.user = lee;
});

describe("recorded deployment journal, via the real scoped handler", () => {
  it("lets a viewer read their own run only, does not cache or modify the log", async () => {
    write([
      log(1, "build activity"),
      log(1, "different run", { deploymentId: "run-b" }),
      log(2, "deployment activity", { stepId: "step-deploy", stream: "provider" }),
      { ...log(3, "not a log line"), type: "status", status: "failed" },
    ]);
    const original = readFileSync(file);
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      deploymentId: "run-a", view: "deployment", origin: "workflow-journal", providerOutput: "not-collected",
      limited: false, buildStep: "done", runStatus: "succeeded",
      lines: [{ seq: 1, line: "build activity" }, { seq: 2, line: "deployment activity" }],
    });
    expect(readFileSync(file)).toEqual(original);
    expect(db().deployments.find(d => d.id === "run-a")?.status).toBe("succeeded");
  });

  it("uses the workflow's recorded build step, not words in unrelated messages", async () => {
    write([log(1, "bundle"), log(2, "build connection ready", { stepId: "step-verify_infrastructure" })]);
    expect(await (await call("run-a", "?view=build")).json()).toMatchObject({
      view: "build", lines: [{ seq: 1, stepId: "step-build", line: "bundle" }],
    });
  });

  it("does not substitute output from a different run or workspace; establishes scope before reading", async () => {
    write([log(1, "belongs to Noa", { deploymentId: "run-b" })]);
    for (const id of ["run-b", "missing-run"])
      expect((await call(id)).status).toBe(404);
    session.user = null;
    const signedOut = await call();
    expect(signedOut.status).toBe(404);
    expect(await signedOut.json()).not.toHaveProperty("lines");
    session.user = noa;
    expect(await (await call("run-b")).json()).toMatchObject({
      origin: "engine-journal", lines: [{ line: "belongs to Noa" }],
    });
  });

  it("limits pages to the newest 100 lines in sequence order", async () => {
    write(Array.from({ length: 104 }, (_, i) => log(103 - i, "note " + (103 - i))));
    const snapshot = await (await call()).json();
    expect(snapshot.limited).toBe(true);
    expect(snapshot.lines).toHaveLength(100);
    expect(snapshot.lines[0].seq).toBe(4);
    expect(snapshot.lines[99].seq).toBe(103);
  });

  it("scans only the file tail, distinguishes clipped history and ignores a partial line", async () => {
    write([log(1, "old wanted line"), log(2, "x".repeat(530_000), { deploymentId: "run-b" }), log(3, "recent wanted line")]);
    writeFileSync(file, JSON.stringify(log(4, "uncommitted tail")), { flag: "a" });
    const snapshot = await (await call()).json();
    expect(snapshot.limited).toBe(true);
    expect(snapshot.lines.map((line: { line: string }) => line.line)).toEqual(["recent wanted line"]);
  });

  it("distinguishes missing notes, a skipped build and a pending deployment; never creates a dummy row", async () => {
    const d = db().deployments.find(d => d.id === "run-a")!;
    d.steps[0].status = "skipped";
    expect(await (await call("run-a", "?view=build")).json()).toMatchObject({ buildStep: "skipped", limited: false, lines: [] });
    d.status = "awaiting_approval";
    d.steps[0].status = "pending";
    expect(await (await call()).json()).toMatchObject({ runStatus: "awaiting_approval", buildStep: "pending", lines: [] });
  });

  it("redacts ordinary credential-shaped placeholders and makes oversized records legible without returning their text", async () => {
    write([
      log(1, "Authorization: Bearer syntheticTestCredential123"),
      log(2, "x".repeat(9000)),
    ]);
    const response = await call();
    const { lines } = await response.json();
    expect(lines[0].line).toContain("[REDACTED]");
    expect(lines[0].line).not.toContain("syntheticTestCredential123");
    expect(lines[1].line).toBe("[Oversized journal line omitted]");
  });

  it("makes the same log projection in the existing live deployment event stream", async () => {
    write([log(1, "Authorization: Bearer syntheticTestCredential123")]);
    const controller = new AbortController();
    const response = await call("run-a", "", events, controller.signal);
    const reader = response.body!.getReader();
    try {
      let received = "";
      while (!received.includes("event: log")) {
        const { done, value } = await reader.read();
        if (done) break;
        received += new TextDecoder().decode(value);
      }
      expect(received).toContain("event: log");
      expect(received).toContain("[REDACTED]");
      expect(received).not.toContain("syntheticTestCredential123");
    } finally {
      controller.abort();
      await reader.cancel();
    }
  });

  it.each(["?view=application", "?view=build&view=deployment"])("refuses an unsupported selection %s", async query => {
    expect((await call("run-a", query)).status).toBe(400);
  });
});

const scoped=(view:"deployment"|"build"="deployment",cursor?:string)=>"?"+new URLSearchParams({view,workspace:"workspace-a",principal:lee.id,project:"a",env:"env-run-a",revision:"rev-run-a",...(cursor?{cursor}:{})});
describe("V3 journal continuation and authority",()=>{
 it("pins a stable end despite appends, prepends disjoint older seqs with scoped cursor echoes, and never claims provider logs",async()=>{
  write(Array.from({length:235},(_,i)=>log(i,"snapshot event "+i)));
  const first=await(await call("run-a",scoped())).json();
  expect(first.scope).toEqual({workspaceId:"workspace-a",principalId:lee.id,role:"viewer",projectId:"a",environmentId:"env-run-a",revisionId:"rev-run-a",deploymentId:"run-a"});
  expect(first.lines.map((r:{seq:number})=>r.seq)).toEqual(Array.from({length:100},(_,i)=>135+i));
  expect(Number.isFinite(Date.parse(first.checkedAt))).toBe(true);expect(first.nextCursor).toMatch(/^f1_[a-f0-9]{32}$/);
  writeFileSync(file,JSON.stringify(log(235,"appended after snapshot"))+"\n",{flag:"a"});
  const next=await(await call("run-a",scoped("deployment",first.nextCursor))).json();
  expect(next.cursor).toBe(first.nextCursor);expect(next.lines.map((r:{seq:number})=>r.seq)).toEqual(Array.from({length:100},(_,i)=>35+i));
  const end=await(await call("run-a",scoped("deployment",next.nextCursor))).json();expect(end.lines).toHaveLength(35);expect(end.nextCursor).toBeUndefined();expect(end.limited).toBe(false);
  expect(JSON.stringify([next,end])).not.toContain("appended after snapshot");
 });
 it("never accepts a different actor/tab/run or truncated file under a previous file cursor; neutral diagnostic only",async()=>{
  write(Array.from({length:104},(_,i)=>log(i,"retained private input")));
  const first=await(await call("run-a",scoped())).json(),token=first.nextCursor;
  for (const path of [scoped("build",token),scoped("deployment","f1_unknown")]){
   const r=await call("run-a",path);expect(r.status).toBe(409);expect(await r.json()).toEqual({error:{message:"Refresh the journal snapshot."}});}
  expect((await call("run-a",scoped("deployment",token)+"&revision=foreign")).status).toBe(400);
  expect((await call("run-a",scoped("deployment",token).replace("principal=lee","principal=noa"))).status).toBe(404);
  db().members.find(m=>m.id===lee.id)!.role="editor";expect((await call("run-a",scoped("deployment",token))).status).toBe(409);
  db().members.find(m=>m.id===lee.id)!.role="viewer";write([log(0,"changed")]);expect((await call("run-a",scoped("deployment",token))).status).toBe(409);
 });
 it("can page past a large unrelated segment using bounded byte windows; never reads it as this deployment or leaks its size/position",async()=>{
  write([log(1,"older selected entry"),...Array.from({length:270},(_,i)=>log(i+11,"other subject "+"x".repeat(3000),{deploymentId:"run-b"})),log(400,"newest selected entry")]);
  let page=await(await call("run-a",scoped())).json();
  const texts=page.lines.map((r:{line:string})=>r.line);
  expect(texts).toEqual(["newest selected entry"]);expect(page.nextCursor).toMatch(/^f1_[a-f0-9]{32}$/);
  for(let n=0;page.nextCursor&&n<6;n++){page=await(await call("run-a",scoped("deployment",page.nextCursor))).json();texts.push(...page.lines.map((r:{line:string})=>r.line));}
  expect(texts).toEqual(["newest selected entry","older selected entry"]);expect(page.nextCursor).toBeUndefined();
  expect(JSON.stringify(page)).not.toMatch(/other subject|fileSize|offset|inode/);
 });
 it("marks only a matching, unambiguous failed step, even when another log says ERROR or reports a HTTP code",async()=>{
  const d=db().deployments.find(d=>d.id==="run-a")!;d.steps[0].status="failed";
  write([log(1,"plain note tied to failed step"),log(2,"ERROR 503 from another step",{stepId:"step-deploy"})]);
  const p=await(await call("run-a",scoped())).json();expect(p.lines[0].fromFailedStep).toBe(true);expect(p.lines[1]).not.toHaveProperty("fromFailedStep");
  d.steps.push({...d.steps[0]});expect((await(await call("run-a",scoped())).json()).lines[0]).not.toHaveProperty("fromFailedStep");
 });
 it("drops previously readable evidence if actor admission changes after the physical read starts",async()=>{
  write([log(1,"DO_NOT_RELEASE_AFTER_REVOKE")]);
  const journalFile=await import("@/lib/server/deployment-journal-file");const orig=journalFile.readFileJournalPage;
  let allow!:()=>void,seen!:()=>void;
  const started=new Promise<void>(r=>{seen=r;});const wait=new Promise<void>(r=>{allow=r;});
  const spy=vi.spyOn(journalFile,"readFileJournalPage").mockImplementationOnce(async(...args)=>{seen();await wait;return orig(...args);});
  try{const inFlight=call("run-a",scoped());await started;db().members=db().members.filter(m=>m.id!==lee.id);allow();
    const r=await inFlight;expect(r.status).toBe(404);expect(await r.text()).not.toMatch(/DO_NOT_RELEASE|lines|checkedAt/);
  }finally{allow();spy.mockRestore();}
 });
});

it("distinguishes an actual retained-text clip from a short human note that ends with an ellipsis",async()=>{
 write([log(0,"Human wrote…")]);const whole=await(await call("run-a",scoped())).json();expect(whole.partial).toBe(false);expect(whole.limited).toBe(false);
 write([log(0,"ordinary build progress. ".repeat(140))]);const clipped=await(await call("run-a",scoped())).json();
 expect(clipped.lines[0].line.endsWith("…")).toBe(true);expect(clipped.partial).toBe(true);expect(clipped.limited).toBe(true);
});

it("does not serve legacy journal, SSE or rollback baseline for an explicit release, even to its viewer",async()=>{
 db().deployments=db().deployments.map(d=>d.id==="run-a"?{...d,executionProtocol:"explicit-v1" as const}:d);
 write([log(0,"only the canonical release journal may project this note")]);
 const {GET:baseline}=await import("@/app/api/deployments/[id]/rollback-baseline/route");
 for(const read of [GET,events,baseline]){const r=await call("run-a","",read);expect(r.status).toBe(404);expect(await r.text()).not.toContain("only the canonical");}
});

import {afterEach,describe,expect,it,vi} from "vitest";
import {journalPublicStepId,journalPublicTime,OVERSIZED_JOURNAL_NOTE,projectJournalLine,readJournalLine} from "@/lib/server/deployment-journal-line";
import {readPostgresJournalPage} from "@/lib/server/deployment-journal-postgres";

const workspace="workspace-a",attempt="deployment-a";
const note=(seq:number,line="note "+seq)=>({workspace_id:workspace,deployment_id:attempt,event_type:"log",seq,ts:"2026-01-01T00:00:00+00:00",step_id:"step-build",stream:"info",line});
type Fixture=ReturnType<typeof note>;
type Backend=(url:URL,init:RequestInit)=>Response|Promise<Response>;
function syntheticDatabase(handler:Backend){
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://fixture.invalid");vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","not-a-real-key");
  const fetch=vi.fn(async(raw:string,init:RequestInit)=>handler(new URL(raw),init));vi.stubGlobal("fetch",fetch);return fetch;
}
function records(rows:Fixture[]):Backend{
  return (u,init)=>{
    const q=u.searchParams,select=q.get("select")??"";
    expect(init.method).toBe("GET");expect(q.get("body->>type")).toBe("eq.log");expect(q.get("workspace_id")).toBe("eq."+workspace);
    expect(q.get("deployment_id")).toBe("eq."+attempt);expect(q.get("order")).toBe("seq.desc");
    const cond=q.get("seq"),filter=q.get("body->>stepId");
    const filtered=rows.filter(r=>r.workspace_id===workspace&&r.deployment_id===attempt&&r.event_type==="log"&&(!filter||"eq."+r.step_id===filter)&&
      (!cond||(cond.startsWith("eq.")?r.seq===Number(cond.slice(3)):r.seq<Number(cond.slice(3))))).sort((a,b)=>b.seq-a.seq).slice(0,Number(q.get("limit")));
    return Response.json(filtered.map(r=>Object.fromEntries(Object.entries(r).filter(([key])=>select.split(",").some(c=>c.split(":")[0]===key)))));
  };
}
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
const read=(view:"deployment"|"build"="build",before?:number,signal=new AbortController().signal)=>readPostgresJournalPage(workspace,attempt,view,before,signal);

describe("bounded, scoped Postgres journal (synthetic REST responses; no database network)",()=>{
  it("reads one new-to-old scoped query at most 101 rows times, returns idempotent ascending pages and no neighboring workspace or build step",async()=>{
    const rows=Array.from({length:104},(_,i)=>note(i));rows.push({...note(900),workspace_id:"foreign"},{...note(901),deployment_id:"different"},{...note(902),step_id:"step-apply"});
    const get=syntheticDatabase(records(rows));
    const newest=await read();expect(newest).toMatchObject({nextBefore:4,partial:false});expect(newest.lines.map(l=>l.seq)).toEqual(Array.from({length:100},(_,i)=>i+4));
    expect(get).toHaveBeenCalledTimes(1);const q=new URL(get.mock.calls[0][0]).searchParams;
    expect(q.get("limit")).toBe("101");expect(q.get("body->>stepId")).toBe("eq.step-build");
    rows.push(note(500));
    const older=await read("build",newest.nextBefore);expect(older.lines.map(l=>l.seq)).toEqual([0,1,2,3]);expect(older.nextBefore).toBeUndefined();
    expect(await read("build",4)).toEqual(older);expect(new URL(get.mock.calls[1][0]).searchParams.get("seq")).toBe("lt.4");
  });
  it("isolates a huge legitimate row, keeps both neighbors with real metadata and never returns a clipped secret prefix",async()=>{
    const rows=[note(8,"earlier"),{...note(9,"z".repeat(550_000)+"PRIVATE_FIXTURE_SENTINEL"),stream:"provider"},note(10,"later")];
    const query=syntheticDatabase(records(rows));const result=await read("deployment");
    expect(result).toEqual({partial:true,lines:[expect.objectContaining({seq:8,line:"earlier"}),{seq:9,ts:"2026-01-01T00:00:00.000Z",stepId:"step-build",stream:"provider",line:OVERSIZED_JOURNAL_NOTE},expect.objectContaining({seq:10,line:"later"})]});
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_FIXTURE_SENTINEL|zzzz/);expect(query).toHaveBeenCalledTimes(5);
    const requests=query.mock.calls.map(([url])=>new URL(url).searchParams);expect(requests[1].get("select")).not.toContain("line:");expect(requests.slice(2).map(q=>q.get("seq"))).toEqual(["eq.10","eq.9","eq.8"]);
  });
  it("caps fallback work rather than fetching 100 potentially oversized bodies; every older accepted seq is reachable exactly once",async()=>{
    const rows=Array.from({length:113},(_,i)=>note(i,"n".repeat(6200)));const query=syntheticDatabase(records(rows));
    const one=await read();expect(one.lines.map(l=>l.seq)).toEqual([105,106,107,108,109,110,111,112]);expect(one.nextBefore).toBe(105);
    expect(query.mock.calls.length).toBe(10);
    const loaded=one.lines.map(l=>l.seq);let pos=one.nextBefore;
    while(pos!==undefined){const res=await read("build",pos),prior=pos;loaded.push(...res.lines.map(l=>l.seq));pos=res.nextBefore;if(pos!==undefined)expect(pos).toBeLessThan(prior);}
    expect(loaded.sort((a,b)=>a-b)).toEqual(Array.from({length:113},(_,i)=>i));
  });
  it("uses a fixed-column index when free-form metadata also exceeds the cap, skips the unprovable row without inventing a stream",async()=>{
    const rows=[note(2,"old legitimate"),{...note(3,"m".repeat(530_000)),step_id:"x".repeat(530_000)}];
    const get=syntheticDatabase(records(rows)),r=await read("deployment");
    expect(r).toEqual({partial:true,lines:[expect.objectContaining({seq:2,line:"old legitimate"})]});
    expect(get.mock.calls.map(([url])=>new URL(url).searchParams.get("select"))).toContain("deployment_id,workspace_id,seq,ts");
    expect(JSON.stringify(r)).not.toContain("xxxx");
  });
  it("refuses a mismatched scope, wrong view/type, duplicate/out-of-order or nonadvancing cursor rather than rendering such rows",async()=>{
    for(const rows of [
      [{...note(2),workspace_id:"other"}],[{...note(2),deployment_id:"other"}],[{...note(2),event_type:"output"}],[{...note(2),step_id:"step-deploy"}],
      [note(3),note(3)],[note(2),note(3)],[note(9)],
    ]){
      syntheticDatabase(()=>Response.json(rows));await expect(read("build",9)).rejects.toThrow("journal did not match");
    }
  });
  it("will not render a foreign body from the fallback or synthesize content for a removed row",async()=>{
    const rows=[note(1,"kept"),note(2,"x".repeat(540_000))],original=records(rows);
    syntheticDatabase((u,init)=>u.searchParams.get("seq")==="eq.1"?Response.json([{...note(1),workspace_id:"other"}]):original(u,init));
    await expect(read()).rejects.toThrow("journal did not match");
    syntheticDatabase((u,init)=>u.searchParams.get("seq")==="eq.1"?Response.json([]):original(u,init));
    const out=await read();expect(out.lines.map(l=>l.seq)).toEqual([2]);expect(out.partial).toBe(true);
  });
  it("an oversized denial is not a successful overflow and never triggers secondary reads; cancellation makes no request",async()=>{
    const calls=syntheticDatabase(()=>new Response("PRIVATE_FIXTURE_SENTINEL"+"x".repeat(540_000),{status:403}));await expect(read()).rejects.toThrow(/HTTP 403/);
    expect(calls).toHaveBeenCalledTimes(1);calls.mockClear();await expect(read("deployment",undefined,AbortSignal.abort())).rejects.toThrow();expect(calls).not.toHaveBeenCalled();
  });
});
describe("shared snapshot and existing SSE safe note projection",()=>{
  it("keeps known stage/sequence/date and strips credential-shaped metadata and sensitive line content; never guesses severity",()=>{
    for(const id of ["s23","step-build","step-verify_application","verify"])expect(journalPublicStepId(id)).toEqual(id);
    for(const id of ["https://fixture.invalid/private","ghp_synthetic_nonsecret_identifier","arn:aws:resource","svc-private","unknown-id"])expect(journalPublicStepId(id)).toBe("");
    const row=readJournalLine({seq:14,ts:"2026-01-01T01:00:00+01:00",stepId:"https://fixture.invalid/private",stream:"provider",line:"Authorization: \u200bBearer syntheticExampleSecret123 https://test.invalid/?ticket=privateExample arn:aws:example:region:123456789012:demo ERROR"});
    expect(row).toMatchObject({stepId:"",ts:"2026-01-01T00:00:00.000Z",stream:"provider"});expect(row).not.toHaveProperty("severity");
    expect(JSON.stringify(row)).not.toMatch(/syntheticExampleSecret123|privateExample|123456789012|test.invalid|fixture.invalid/);
    expect(JSON.stringify(row)).toContain("ERROR");
  });
  it("requires real UTC-comparable calendar timestamps and redacts before byte truncation",()=>{
    for(const ts of ["0","2026-02-30T10:00:00Z","2026-03-01T24:10:00Z","2026-03-01T10:00:00",null])expect(journalPublicTime(ts)).toBeUndefined();
    const row=readJournalLine({seq:6,ts:note(1).ts,stepId:"s0",stream:"info",line:"x ".repeat(1007)+"Authorization: Bearer syntheticExampleSecret123456"+"z".repeat(60)});
    expect(row?.line).toContain("[REDACTED]");expect(Buffer.byteLength(row!.line)).toBeLessThanOrEqual(2048);expect(row!.line).not.toContain("syntheticExample");
    const input={seq:6,ts:note(1).ts,stepId:"s0",stream:"info"};
    expect(projectJournalLine({...input,line:"A normal note ending in …"})?.partial).toBe(false);
    expect(projectJournalLine({...input,line:"ordinary step message ".repeat(180)})?.partial).toBe(true);
  });
});

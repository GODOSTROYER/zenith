/** Executes equivalent scoped read SQL against the actual checked-in deployment_events DDL.
 * The REST transport itself is a local shim; no Supabase server, provider, network or production data. */
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {expect,it,vi} from "vitest";
import {readPostgresJournalPage} from "@/lib/server/deployment-journal-postgres";
import {OVERSIZED_JOURNAL_NOTE} from "@/lib/server/deployment-journal-line";

it("carries the deployment_events schema's exact workspace/view/sequence and safe long-row fallback through local PostgreSQL",async()=>{
  const ddl=readFileSync("supabase/migrations/0001_system_of_record.sql","utf8").match(/create table if not exists public\.deployment_events\s*\([\s\S]+?\n\);/i)?.[0];
  expect(ddl).toBeTruthy();const sql=new PGlite();
  try{
    await sql.exec(ddl!);
    const put=async(seq:number,ws:string,attempt:string,step:string,line:string)=>sql.query("insert into public.deployment_events(deployment_id,seq,workspace_id,ts,body) values($1,$2,$3,$4,$5::jsonb)",
      [attempt,seq,ws,"2026-01-01T00:00:00Z",JSON.stringify({type:"log",stepId:step,stream:"info",line})]);
    await put(10,"team","attempt","step-build","predecessor");await put(11,"team","attempt","step-build","z".repeat(600_000)+"hiddenSynthetic");
    await put(12,"team","attempt","step-deploy","deployment transition");await put(13,"other","attempt","step-build","foreignScope");await put(14,"team","another","step-build","siblingRun");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://fixture.invalid");vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","not-a-real-key");
    const transport=vi.fn(async(raw:string,init:RequestInit)=>{
      const u=new URL(raw),q=u.searchParams;expect(init.method).toBe("GET");expect(q.get("order")).toBe("seq.desc");expect(q.get("body->>type")).toBe("eq.log");
      const columns=q.get("select")!.split(",").map(part=>{
        if(["deployment_id","workspace_id","seq","ts"].includes(part))return part;
        const projections={"event_type:body->>type":"body->>'type' as event_type","step_id:body->>stepId":"body->>'stepId' as step_id","stream:body->>stream":"body->>'stream' as stream","line:body->>line":"body->>'line' as line"};
        if(!Object.hasOwn(projections,part))throw Error("Unexpected projection");return projections[part as keyof typeof projections];
      });
      const k=q.get("seq"),args=[q.get("workspace_id")!.slice(3),q.get("deployment_id")!.slice(3),k?Number(k.slice(3)):null,q.has("body->>stepId"),Number(q.get("limit"))];
      const result=await sql.query("select "+columns.join(",")+" from public.deployment_events where workspace_id=$1 and deployment_id=$2 and body->>'type'='log' and ($3::integer is null or seq "+(k?.startsWith("eq.")?"=":"<")+" $3::integer) and ($4::boolean=false or body->>'stepId'='step-build') order by seq desc limit $5",args);
      return Response.json(result.rows);
    });
    vi.stubGlobal("fetch",transport);
    const r=await readPostgresJournalPage("team","attempt","build",undefined,new AbortController().signal);
    expect(r.partial).toBe(true);expect(r.lines.map(row=>[row.seq,row.line])).toEqual([[10,"predecessor"],[11,OVERSIZED_JOURNAL_NOTE]]);
    expect(JSON.stringify(r)).not.toMatch(/hiddenSynthetic|siblingRun|foreignScope|deployment transition/);
    const older=await readPostgresJournalPage("team","attempt","deployment",11,new AbortController().signal);expect(older.lines.map(row=>row.seq)).toEqual([10]);
    expect(Number((await sql.query<{n:number}>("select count(*)::int n from public.deployment_events")).rows[0].n)).toBe(5);
  }finally{vi.unstubAllGlobals();vi.unstubAllEnvs();await sql.close();}
},120000);

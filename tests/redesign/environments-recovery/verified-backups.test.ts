import { describe, expect, it } from "vitest";
import { emptyManifest } from "@/lib/domain/types";
import { backupPolicyView, draftCopyName, exportStatus, matchingCopyReceipts, matchingDatabase, restoreCutoverReview, verifiedDatabaseExports, type BackupResourcePage, type PortabilityEvidence, type VerifiedExport, type RestoreReceipt } from "@/lib/view/verified-backups";
import { recordedRecoveryPredecessor } from "@/lib/view/env-recovery-options";
import { res, svc } from "../view/fixtures";

const at = "2026-12-17T00:00:00Z";
const scope = { workspaceId:"w",projectId:"p",environmentId:"env" };
const source = res("node-source","postgres",{name:"ledger"});
const copy = res("node-copy","postgres",{name:"ledger-restore"});
const inventory: BackupResourcePage = { environmentId:scope.environmentId, rows:[
  { id:"rs",node:{address:"postgres/ledger",kind:"postgres",origin:[source.id],provider:"aws",ownership:"managed"},
    observation:{ address:"postgres/ledger",observedAt:at,presence:"present",simulated:false,attributes:{ backupRetentionPeriod:{state:"known",value:7} } } },
  { id:"rc",node:{address:"postgres/ledger-restore",kind:"postgres",origin:[copy.id],provider:"aws",ownership:"managed"} },
] };
const point: VerifiedExport = {...scope,id:"pex",resourceId:"rs",operationId:"export-op",address:"postgres/ledger",kind:"postgres",byteSize:512,verifiedAt:at,contentDigest:"a".repeat(64)};
const restore: RestoreReceipt = {...scope,id:"prs",targetResourceId:"rc",targetAddress:"postgres/ledger-restore",operationId:"restore-op",
  status:"verified",kind:"postgres",exportId:point.id,observedContentDigest:point.contentDigest,expectedContentDigest:point.contentDigest,verifiedAt:at};
const response = (patch: Partial<PortabilityEvidence> = {}): PortabilityEvidence => ({environmentId:scope.environmentId,exports:[point],restores:[restore],truncated:false,...patch});

describe("verified backup evidence",()=>{
  it("matches by exact immutable origin and refuses foreign, duplicate and truncated inventory",()=>{
    expect(matchingDatabase(inventory,scope.environmentId,source)?.id).toBe("rs");
    expect(matchingDatabase({...inventory,environmentId:"other"},scope.environmentId,source)).toBeUndefined();
    expect(matchingDatabase({...inventory,rows:[...inventory.rows,inventory.rows[0]]},scope.environmentId,source)).toBeUndefined();
    expect(matchingDatabase({...inventory,nextCursor:"opaque"},scope.environmentId,source)).toBeUndefined();
    expect(matchingDatabase(inventory,scope.environmentId,{...source,id:"other"})).toBeUndefined();
    expect(backupPolicyView(emptyManifest(),emptyManifest(),inventory.rows[0]).retention).toEqual({days:7,observedAt:at});
    expect(backupPolicyView(emptyManifest(),undefined,{...inventory.rows[0],observation:{...inventory.rows[0].observation!,simulated:true}}).retention).toBeUndefined();
  });

  it("only shows completed scoped export rows, preserving unknown instead of inventing progress",()=>{
    const exp = verifiedDatabaseExports(response({exports:[point,{...point,id:"foreign",projectId:"other"},{...point,id:"other-resource",resourceId:"rc"}]}),inventory.rows[0],scope);
    expect(exp.map(e=>e.id)).toEqual(["pex"]);
    expect(exportStatus(exp,"pex")?.state).toBe("verified");
    expect(exportStatus(exp,"unknown")).toBeUndefined();
    expect(verifiedDatabaseExports(response(),inventory.rows[1],scope)).toEqual([]);
  });

  it("refuses duplicate identities even across unmatched rows and sorts scoped exports by timestamp", () => {
    expect(matchingDatabase({ ...inventory, rows: [...inventory.rows, { ...inventory.rows[1], id: "rs" }] }, scope.environmentId, source)).toBeUndefined();
    const duplicate = { ...point, workspaceId: "other" };
    const later = { ...point, id: "later", verifiedAt: "2026-12-17T00:05:00+00:00" };
    const earlier = { ...point, id: "earlier", verifiedAt: "2026-12-17T02:00:00+03:00" };
    const missingOperation = { ...point, id: "not-linkable", operationId: "" };
    expect(verifiedDatabaseExports(response({ exports: [point, later, earlier, duplicate, missingOperation] }), inventory.rows[0], scope)
      .map(p => p.id)).toEqual(["later", "earlier"]);
  });

  it("links copy status to the exact export and recorded digest; mismatch cannot become pass",()=>{
    const mismatch = {...restore,id:"mismatch",status:"mismatch" as const,observedContentDigest:"b".repeat(64)};
    const evidence = response({restores:[restore,mismatch,{...mismatch,id:"lying",status:"verified"},{...restore,id:"origin",targetResourceId:"rs"},{...restore,id:"foreign",environmentId:"other"}]});
    expect(matchingCopyReceipts(evidence,scope,[point]).map(r=>[r.record.id,r.verdict])).toEqual([["prs","verified"],["mismatch","mismatch"]]);
    expect(matchingCopyReceipts(evidence,scope,[])).toEqual([]);
    expect(matchingCopyReceipts(evidence, scope, [{ ...point, projectId: "unrelated" }])).toEqual([]);
    expect(matchingCopyReceipts(response({ restores: [{ ...restore, verifiedAt: "2026-12-16T23:59:59Z" }] }), scope, [point])).toEqual([]);
    expect(matchingCopyReceipts(response({ restores: [restore, { ...restore, targetAddress: "postgres/conflicting" }] }), scope, [point])).toEqual([]);
  });

  it("retains both database names, detects generated key changes and never creates a connection switch",()=>{
    const manifest={...emptyManifest(),resources:[source,copy],services:[svc("api")],bindings:[{id:"b",from:"api",to:source.id,capability:"sql" as const}]};
    expect(draftCopyName(source.name,manifest)).toBe("ledger-restore-2");
    const review=restoreCutoverReview({manifest,source,target:copy,serviceId:"api",environment:{name:"Production",class:"production"}});
    expect(review).toMatchObject({current:"ledger",proposed:"ledger-restore",keysChange:true,production:true});
    expect(review?.fromKeys).toContain("LEDGER_URL");
    expect(review?.proposedKeys).toContain("LEDGER_RESTORE_URL");
    expect(review?.blocked).toContain("No approved cutover");
    expect(restoreCutoverReview({manifest,source,target:copy,serviceId:"ghost",environment:{name:"Production",class:"production"}})).toBeUndefined();
  });

  it("shows collisions and additional consumers even when a URL alias is stable", () => {
    const app = svc("api", { env: [{ key: "LEDGER_RESTORE_HOST", value: "pretend" }] });
    const manifest = { ...emptyManifest(), resources: [source, copy], services: [app, svc("worker")], bindings: [
      { id: "sql", from: app.id, to: source.id, capability: "sql" as const, envAlias: "DATABASE_URL" },
      { id: "also-sql", from: "worker", to: source.id, capability: "sql" as const },
    ] };
    const review = restoreCutoverReview({ manifest, source, target: copy, serviceId: app.id, environment: { name: "Preview", class: "sandbox" } });
    expect(review?.fromKeys[0]).toBe("DATABASE_URL");
    expect(review?.proposedKeys[0]).toBe("DATABASE_URL");
    expect(review).toMatchObject({ keysChange: true, keyConflicts: ["LEDGER_RESTORE_HOST"], otherConsumers: 1 });
    expect(JSON.stringify(review)).not.toContain("pretend");
  });

  it("uses actual scoped previous live history, including a higher number after a rollback",()=>{
    const environment={ id:"env",projectId:"p",deployedRevisionId:"r1" };
    const revisions=[{id:"r1",number:1},{id:"r2",number:2},{id:"other",number:20}];
    const succeeded={id:"d",status:"succeeded" as const,projectId:"p",environmentId:"env",revisionId:"r1",previousRevisionId:"r2",createdAt:at};
    expect(recordedRecoveryPredecessor([{...succeeded,environmentId:"foreign",previousRevisionId:"other"},succeeded],environment,revisions)?.id).toBe("r2");
    expect(recordedRecoveryPredecessor([{...succeeded,status:"failed"}],environment,revisions)).toBeUndefined();
  });
});

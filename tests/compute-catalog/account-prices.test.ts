import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { publishPriceBook } from "../../scripts/cost/price-book";
import { resolveComputeAccounts } from "@/lib/compute-catalog/account-identity";
import { accountBookPath, readProductionAccountPricing } from "@/lib/compute-catalog/account-prices";
import { recommendCompute } from "@/lib/compute-catalog/recommend";
import type { ComputeCatalog, ComputeOffer } from "@/lib/compute-catalog/types";

const awsAccount = "123456789012", otherAccount = "123456789013";
const observed = "2026-12-01T10:00:00.000Z", now = "2026-12-01T12:00:00.000Z";
const start = "2026-11-25T00:00:00.000Z", end = "2027-01-31T00:00:00.000Z";
const commonColumns = { accountId: "Account", region: "Region", instanceType: "SKU", unit: "Unit", currency: "Currency",
  operatingSystem: "OS", tenancy: "Tenancy", rowId: "Line", effectiveAt: "Start", expiresAt: "End" };
const base = { Account: awsAccount, Region: "us-east-1", SKU: "m6i.2xlarge", Currency: "USD", OS: "Linux", Tenancy: "shared", Start: start, End: end, Line: "term-1", Unit: "Hrs" };
const source = { kind: "aws_ec2_prices" as const, url: "https://prices.invalid/data", retrievedAt: observed };
const offer: ComputeOffer = { provider: "aws", region: base.Region, zone: "us-east-1a", instanceType: base.SKU, id: "vm",
  operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand", vcpus: 8, memoryMiB: 32_768, cpuMode: "sustained",
  architecture: "x86_64", offeringState: "catalog_only", specSource: source, warnings: [], price: { hourlyUsd: "1.23456", source } };
const catalog: ComputeCatalog = { version: "fixture", schemaVersion: 1, generatedAt: now, offers: [offer], sources: [source], coverage: [], warnings: [] };
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "acct-terms-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

type Document = { kind: string; columns: Record<string,string>; data: Record<string,unknown>[]; scope?: string; usageKey?: string; at?: string };
async function setup(docs: Document[], account = awsAccount) {
  const documents = [];
  for (const [i,d] of docs.entries()) {
    const file = i + ".json", raw = JSON.stringify(d.data);
    await writeFile(join(dir, file), raw);
    documents.push({ documentId: "export-" + i, kind: d.kind, file, columns: { ...commonColumns, ...d.columns }, sha256: createHash("sha256").update(raw).digest("hex"),
      scope: d.scope ?? "regional", usageKey: d.usageKey, format: "json", retrievedAt: d.at ?? observed });
  }
  const bindings = join(dir,"bindings.json");
  await writeFile(bindings, JSON.stringify({version:1, documents}));
  const args = ["publish-account", "--workspace", "ws", "--environment", "env", "--provider", "aws", "--account", account, "--dir", dir, "--bindings", bindings];
  await publishPriceBook(args);
  return args;
}
async function solve(pricing?: Record<string, unknown>, account: string | undefined = awsAccount, extra?: Record<string, unknown>) {
  const accountPricing = await readProductionAccountPricing("ws", "env", { aws: account }, dir);
  return recommendCompute(catalog, { hardware: {}, selectionMode: "discovery", instanceCount: 2, hoursPerMonth: 10, pricing, ...extra }, { now, accountPricing });
}
const negotiated = (data: Record<string,unknown>[] = [{ ...base, Hourly: "1.9" }]): Document =>
  ({ kind: "negotiated_rate", columns: { hourlyUsd:"Hourly" }, data });
describe("production account rates", () => {
  it("extracts exact contract figures from authenticated scope even above public and labels its provenance", async () => {
    await setup([negotiated([{ ...base, Account: otherAccount, Line: "wrong", Hourly: "0.02" }, { ...base, Hourly: "1.9" }])]);
    const chosen = (await solve()).chosen;
    expect(chosen?.monthlyComparedUsd).toBe("38");
    expect(chosen?.pricing?.accountPricing).toMatchObject({ basis:"account_terms", kind:"negotiated_rate", accountId:awsAccount,
      documentId:"export-0", rowId:"term-1", expiresAt:end, sha256:expect.stringMatching(/^[0-9a-f]{64}$/), bindingSha256:expect.stringMatching(/^[0-9a-f]{64}$/) });
    const fallback = (await solve(undefined, otherAccount)).chosen;
    expect(fallback?.pricing).toMatchObject({ accountPricing:{ basis:"public_fallback", reason:"account_terms_unpublished" }, monthlyTotalUsd:"24.6912" });
    const otherWorkspace = await readProductionAccountPricing("ws-b","env",{aws:awsAccount},dir);
    expect(otherWorkspace.aws).toEqual({reason:"account_terms_unpublished"});
  });
  it("discloses absent, stale, conflicting, expired, future and corrupt terms without using legacy private rows", async () => {
    const fallback = async () => (await solve()).chosen?.pricing?.accountPricing;
    expect(await fallback()).toEqual({basis:"public_fallback",reason:"account_terms_unpublished"});
    await setup([{...negotiated(), at:"2026-11-25T00:00:00.000Z"}]);
    expect(await fallback()).toEqual({basis:"public_fallback",reason:"account_term_stale"});
    await setup([negotiated([{...base, End: observed, Hourly:"0.2"}])]);
    expect(await fallback()).toEqual({basis:"public_fallback",reason:"account_term_expired"});
    await setup([negotiated([{...base, Hourly:"0.2", Start:"2026-12-02T00:00:00.000Z"}])]);
    expect(await fallback()).toEqual({basis:"public_fallback",reason:"account_term_not_effective"});
    await setup([negotiated([{...base, Hourly:"0.2"},{...base, Hourly:"0.4", Line:"overlap"}])]);
    expect(await fallback()).toEqual({basis:"public_fallback",reason:"account_terms_overlap"});
    await writeFile(accountBookPath(dir,"ws","env","aws",awsAccount), "{}");
    expect(await fallback()).toEqual({basis:"public_fallback",reason:"account_terms_invalid"});
    const accounts = await readProductionAccountPricing("ws","env",{},dir);
    const r = recommendCompute(catalog,{ hardware:{}, selectionMode:"discovery", pricing:{models:["private"]} },
      {now, accountPricing:accounts, priceBook:{version:1,workspaceId:"ws",environmentId:"env",charges:[],options:[{
        model:"private", hourlyUsd:"0", source:"unaudited", provider:"aws", region:base.Region, instanceType:base.SKU, id:"x",
        retrievedAt:observed,effectiveAt:start,expiresAt:end}]}});
    expect(r.chosen).toBeNull();
  });
  it("applies a documented discount, prices spillover and charges the whole fixed amortized commitment", async () => {
    await setup([{kind:"discount",columns:{percentOff:"Discount"},data:[{...base, Unit:"percent_off_list",Discount:"25"}]}]);
    expect((await solve()).chosen?.monthlyComparedUsd).toBe("18.5184");
    for (const kind of ["committed_use", "reservation"]) {
      await setup([{kind,columns:{availableUnits:"Remaining",monthlyUsdPerUnit:"Fixed",incrementalHourlyUsd:"Hourly"},
        data:[{...base,Unit:"allocated_instance",Remaining:1,Fixed:"19.25",Hourly:"0.1"}]}]);
      expect((await solve()).chosen).toMatchObject({hourlyComputeUsd:null, monthlyComparedUsd:"32.5956",pricing:{accountPricing:{kind,coveredUnits:1,publicUnits:1,monthlyFixedUsd:"19.25"}}});
    }
  });
  it("admits sourced zonal Spot, voluntary reservation offers and a complete flat usage meter", async () => {
    const discount: Document = {kind:"discount",columns:{percentOff:"Percent"},data:[{...base, Unit:"percent_off_list",Percent:"25"}]};
    const spot: Document = {kind:"spot", scope:"zonal", columns:{zone:"Zone", hourlyUsd:"Hourly"},data:[{...base,Line:"spot",Zone:"us-east-1a",Hourly:"0.08"}]};
    const reservation: Document = {kind:"reservation_offer",columns:{months:"Months",upfrontUsd:"Upfront",recurringMonthlyUsd:"Monthly"},
      data:[{...base,Line:"ri",Unit:"reservation_term",Months:"12",Upfront:"60",Monthly:"5"}]};
    const usage: Document = {kind:"flat_usage",usageKey:"egress",columns:{sku:"Meter",unitUsd:"Charge",tierFrom:"From",tierEnd:"To"},
      data:[{...base,Line:"egress",Unit:"GiB",Meter:"exported-meter",Charge:"0.08",From:"0",To:"Inf"}]};
    await setup([discount,spot,reservation,usage]);
    const monthlyUsage = [{key:"egress",unit:"GiB",quantity:"100"}];
    const quote = (await solve({models:["spot","on_demand"],allowInterruptions:true,monthlyUsage})).chosen?.pricing;
    expect(quote).toMatchObject({model:"spot",monthlyTotalUsd:"9.6",accountPricing:{basis:"verified_purchase_option",kind:"spot"},charges:[{monthlyUsd:"8",accountEvidence:{rowId:"egress"}}]});
    expect((await solve({models:["commitment"],maxCommitmentMonths:12,monthlyUsage})).chosen?.pricing).toMatchObject({
      model:"commitment",monthlyTotalUsd:"28",term:{months:12,totalObligationUsd:"240"}});
    expect((await solve({models:["commitment"],maxCommitmentMonths:3})).chosen).toBeNull();
    expect((await solve({monthlyUsage:[{key:"egress",unit:"GB",quantity:"100"}]})).chosen).toBeNull();
    await expect(setup([{...usage,data:[{...usage.data[0],To:"100"}]}])).rejects.toThrow();
  });
  it("ranks a reliable full-month VM ahead of a one-day contract and rejects conflicting Spot evidence", async () => {
    const ends = "2026-12-01T13:00:00.000Z";
    await setup([negotiated([{...base, End:ends, Hourly:"0.3"}])]);
    expect((await solve()).chosen?.pricing?.accountPricing).toEqual({basis:"public_fallback",reason:"account_term_expires_during_usage"});
    const accountPricing = await readProductionAccountPricing("ws","env",{aws:awsAccount},dir);
    const azureOffer: ComputeOffer = {...offer,id:"az",provider:"azure",region:"eastus",instanceType:"standard-8",zone:undefined,
      price:{hourlyUsd:"0.8",source:{...source,kind:"azure_retail_prices"}}};
    const compared = recommendCompute({...catalog,offers:[offer,azureOffer]}, {hardware:{},selectionMode:"discovery",hoursPerMonth:730}, {now,accountPricing});
    expect(compared.chosen?.offer.id).toBe("az");
    expect(compared.providers.aws.best?.monthlyComparedUsd).toBe("901.2288");
    // Evidence refresh can be due tomorrow while the actual agreement covers the projection.
    await setup([{...negotiated([{...base,End:ends,ContractEnd:end,Hourly:"0.3"}]),columns:{hourlyUsd:"Hourly",contractEndAt:"ContractEnd"}}]);
    expect((await solve()).chosen?.pricing?.accountPricing).toMatchObject({basis:"account_terms",contractEndAt:end,projectionEndsAt:"2027-01-01T12:00:00.000Z"});
    await setup([{...negotiated([{...base,End:end,ContractEnd:ends,Hourly:"0.3"}]),columns:{hourlyUsd:"Hourly",contractEndAt:"ContractEnd"}}]);
    expect((await solve()).chosen?.pricing?.accountPricing).toMatchObject({basis:"public_fallback",reason:"account_term_expires_during_usage"});
    const spot: Document = {kind:"spot", scope:"zonal",columns:{zone:"AZ",hourlyUsd:"Price"},data:[
      {...base,Line:"first",AZ:"us-east-1a",Price:"0.1"}, {...base,Line:"second",AZ:"us-east-1a",Price:"0.3"},
    ]};
    await setup([spot]);
    expect((await solve({models:["spot"],allowInterruptions:true})).chosen).toBeNull();
  });
  it.each([["gcp","billing-project"],["azure","d3279237-ad3d-47f1-8822-ce33badaaa12"]] as const)("publishes native CSV rows for a %s account", async (provider, account) => {
    const raw = [Object.values(commonColumns).concat("Hourly").join(","),
      [account,base.Region,base.SKU,"Hrs","USD","Linux","shared","native-line",start,end,"0.873210"].join(",")].join("\n");
    const digest = createHash("sha256").update(raw).digest("hex");
    await writeFile(join(dir,"billing.csv"), raw);
    const bindings = join(dir,"bindings-csv.json");
    await writeFile(bindings,JSON.stringify({version:1,documents:[{documentId:"source",kind:"negotiated_rate",scope:"regional",format:"csv",file:"billing.csv",
      sha256:digest,retrievedAt:observed,columns:{...commonColumns,hourlyUsd:"Hourly"}}]}));
    await publishPriceBook(["publish-account","--workspace","ws","--environment","env","--provider",provider,"--account",account,"--dir",dir,"--bindings",bindings]);
    const state = (await readProductionAccountPricing("ws","env",{[provider]:account},dir))[provider];
    expect("rates" in state && [...state.rates.values()][0][0]).toMatchObject({hourlyUsd:"0.873210",sha256:digest,rowId:"native-line"});
  });
  it("rejects a stale export digest, missing account, bad scope or imprecise JSON number without replacing the book", async () => {
    const args = await setup([negotiated()]);
    const file = accountBookPath(dir,"ws","env","aws",awsAccount);
    const prev = await readFile(file,"utf8");
    await writeFile(join(dir,"0.json"), JSON.stringify([{...base,Hourly:"0.01"}]));
    await expect(publishPriceBook(args)).rejects.toThrow(/checksum/);
    await expect(setup([negotiated([{...base, Account:otherAccount,Hourly:"0.1"}])])).rejects.toThrow(/No billing/);
    await expect(setup([negotiated([{...base, Hourly:0.1}])])).rejects.toThrow(/billing row/);
    await expect(setup([{...negotiated([{...base,Hourly:"0.1"}]),scope:"zonal",columns:{hourlyUsd:"Hourly",zone:"Missing"}}])).rejects.toThrow(/zone/);
    expect(await readFile(file,"utf8")).toBe(prev);
  });
  it("resolves one verified account per provider, honoring a bound, revoked or ambiguous environment", () => {
    const row = {workspaceId:"ws",provider:"aws",accountId:awsAccount,verified:true,connectionId:"conn-1"};
    const second = {...row,accountId:otherAccount,connectionId:"conn-2"};
    const gcp = {...row,provider:"gcp",accountId:"billing-project",connectionId:"g"};
    expect(resolveComputeAccounts("ws",{id:"env",platformConnectionId:"conn-1",provider:"aws"},[second,row,gcp])).toEqual({aws:awsAccount,gcp:gcp.accountId});
    expect(resolveComputeAccounts("ws",undefined,[second,row,gcp])).toEqual({gcp:gcp.accountId});
    expect(resolveComputeAccounts("ws",{id:"deleted-primary"},[row,gcp])).toEqual({});
    expect(resolveComputeAccounts("ws",{id:"deleted-primary",provider:"aws"},[second,gcp])).toEqual({gcp:gcp.accountId});
    expect(resolveComputeAccounts("ws",{id:"conn-1",provider:"aws"},[{...row,verified:false},second])).toEqual({});
    expect(resolveComputeAccounts("ws",{id:"conn-1",provider:"aws",revokedAt:now},[row,{...gcp,workspaceId:"other"}])).toEqual({});
  });
});

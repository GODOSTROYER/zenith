import {describe,expect,it} from "vitest";
import {normalizeRows} from "@/lib/controlplane/db/executor";
import {dbNow,n} from "@/lib/beta/release-intake/contracts";
import type {Sql} from "@/lib/controlplane/types";
describe("checked native Sql adapter contract",()=>{
 it("real postgres int8 parser output is checked before policy arithmetic; no strings, floats or unsafe rounding",async()=>{
  const rows=normalizeRows<{ms:number}>([{ms:1780000000123n}]);
  const tx={query:async()=>rows} as unknown as Sql;
  expect(await dbNow(tx)).toBe(1780000000123);expect(n(rows[0].ms)).toBe(1780000000123);
  expect(()=>normalizeRows([{n:9007199254740992n}])).toThrow();expect(()=>normalizeRows([{n:-9007199254740992n}])).toThrow();
  for(const v of ["1","0x21","",null,1.9,Number.POSITIVE_INFINITY,9007199254740992])expect(n(v)).toBeNaN();
 });
});

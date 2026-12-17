import {describe,expect,it} from "vitest";
import {firstServiceOptions,serviceNameFromImage,isPlausibleImage} from "@/lib/view/setup-first-service";
import {safeReturnTo,isWorkspaceAdmin} from "@/lib/view/setup-github";
import {formatUtcTime,maskAccountId} from "@/lib/view/setup-connections";
describe("first-service routes",()=>{
 it("retains safe UI access restrictions for repository installation and editing",()=>{
  expect(firstServiceOptions("viewer").every(o=>o.disabled)).toBe(true);
  expect(firstServiceOptions("editor").filter(o=>o.disabled).map(o=>o.id)).toEqual(["github"]);
  expect(firstServiceOptions("admin").every(o=>!o.disabled)).toBe(true);
  expect(isWorkspaceAdmin(null,true)).toBe(false);
 });
 it("keeps return navigation inside the selected project",()=>{
  expect(safeReturnTo("/p/home/setup/review?env=prod","home")).toBe("/p/home/setup/review?env=prod");
  expect(safeReturnTo("/p/other/setup","home")).toBeUndefined();
  expect(safeReturnTo("/overview","home")).toBeUndefined();
 });
 it("derives the suggested service name and never exposes a complete cloud account identifier",()=>{
  expect(serviceNameFromImage("ghcr.io/acme/billing-api:1.4")).toBe("billing-api");
  expect(isPlausibleImage("two words")).toBe(false);
  expect(maskAccountId("123456789012")).toBe("•••• 9012");
  expect(maskAccountId("")).toBeUndefined();
  expect(formatUtcTime("2026-12-16T09:54:00Z")).toBe("09:54 UTC");
 });
});

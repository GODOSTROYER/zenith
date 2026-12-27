import { describe, expect, it, vi } from "vitest";
import type { AwsClientCtor } from "@/lib/credentials/types";
import { classifyResource, takeInventory, type InventoryPorts, type InventoryRecords } from "@/lib/env-lifetime/inventory";
import { inventoryDue } from "@/lib/env-lifetime/inventory-job";

/** AWS is mocked here: these tests prove how answers are handled, not what a real account returns. */
const NOW = new Date("2026-12-20T08:00:00.000Z");
const LATER = "2026-12-24T08:00:00.000Z";
const target = { workspaceId: "ws", connectionId: "c", regions: ["eu-west-1"] };
const tags = (environment?: string, resource?: string, workspace = "ws") => ({ "zenith:managed": "true", "zenith:workspace": workspace, ...(environment ? { "zenith:environment": environment } : {}), ...(resource ? { "zenith:resource": resource } : {}) });
const mapping = (name: string, t: Record<string, string>) => ({ ResourceARN: `arn:aws:sqs:eu-west-1:123456789012:${name}`, Tags: Object.entries(t).map(([Key, Value]) => ({ Key, Value })) });
const records: InventoryRecords = {
  environments: new Map([["live", { id: "live", connectionId: "c", expiresAt: LATER }], ["old", { id: "old", connectionId: "c", expiresAt: "2026-12-19T08:00:00.000Z" }], ["bad", { id: "bad", connectionId: "c", expiresAt: "soon" }], ["moved", { id: "moved", connectionId: "other", expiresAt: LATER }]]),
  resources: new Map([["live", new Map([["queue", "active"], ["gone", "deleted"]])], ["old", new Map([["queue", "active"]])]]),
};
type Page = { ResourceTagMappingList?: unknown; PaginationToken?: string } | Error;
type Send = (region: string, token: string | undefined) => Page;
function aws(send: Send) {
  const calls: { region: string; token?: string; filters: unknown }[] = [];
  const session = { accountId: "123456789012", client: <C>(_: AwsClientCtor<C>, o?: { region?: string }) => ({
    async send(command: { input: { PaginationToken?: string; TagFilters: unknown } }) {
      calls.push({ region: o!.region!, token: command.input.PaginationToken, filters: command.input.TagFilters });
      const page = send(o!.region!, command.input.PaginationToken);
      if (page instanceof Error) throw page;
      return page;
    } }) as C };
  const recordsRead = vi.fn(async () => records);
  const ports: InventoryPorts = { withObserveSession: async (_t, _s, fn) => fn(session), records: recordsRead };
  return { ports, calls, recordsRead };
}
const empty = { ResourceTagMappingList: [], PaginationToken: "" };

describe("classifying a tagged resource", () => {
  it.each([
    ["owned", tags("live", "queue")], ["unknown", tags("live", "unseen")], ["unknown", tags("live")], ["orphaned", tags("live", "gone")],
    ["expired", tags("old", "queue")], ["expired", tags("bad", "queue")], ["orphaned", tags("removed", "queue")], ["unknown", tags()], ["unknown", tags("live", "queue", "another")], ["unknown", tags("moved", "queue")],
  ])("is %s for %j", (cls, t) => expect(classifyResource({ arn: "a", region: "r", tags: t }, target, records, NOW).class).toBe(cls));
});

describe("taking an inventory", () => {
  it("reads every page of every region and reports each kind", async () => {
    const { ports, calls, recordsRead } = aws((region, token) => region === "us-east-1" ? empty : token === undefined
      ? { ResourceTagMappingList: [mapping("a", tags("live", "queue"))], PaginationToken: "next" }
      : { ResourceTagMappingList: [mapping("b", tags("old", "queue")), mapping("c", tags("removed", "queue")), mapping("d", tags("live", "unseen"))], PaginationToken: "" });
    const reading = await takeInventory(target, ports, { now: () => NOW });
    expect(reading).toMatchObject({ outcome: "complete", accountId: "123456789012", regions: ["eu-west-1", "us-east-1"], observedAt: NOW.toISOString(), counts: { owned: 1, expired: 1, orphaned: 1, unknown: 1 } });
    expect(reading.report.items.map((i) => i.class)).toEqual(["orphaned", "expired", "unknown", "owned"]);
    expect(calls.map((c) => [c.region, c.token])).toEqual([["eu-west-1", undefined], ["eu-west-1", "next"], ["us-east-1", undefined]]);
    expect(calls[0].filters).toEqual([{ Key: "zenith:managed", Values: ["true"] }]);
    expect(recordsRead).toHaveBeenCalledWith(target, ["live", "old", "removed"]);
  });

  const denied = Object.assign(new Error("not authorized for 123456789012"), { name: "AccessDeniedException" });
  it.each<[string, Send, string]>([
    ["the first page is denied", () => denied, "access_denied"],
    ["a later page is denied", (_r, token) => token ? denied : { ResourceTagMappingList: [mapping("a", tags("live", "queue"))], PaginationToken: "n" }, "access_denied"],
    ["one region is denied", (region) => region === "us-east-1" ? denied : empty, "access_denied"],
    ["AWS throttles", () => Object.assign(new Error("slow"), { name: "ThrottlingException" }), "throttled"],
    ["a page has no list", () => ({}), "read_failed"],
    ["the same page token repeats", () => ({ ResourceTagMappingList: [], PaginationToken: "same" }), "too_many_resources"],
    ["pages never end", (_r, token) => ({ ResourceTagMappingList: [], PaginationToken: String(Number(token ?? 0) + 1) }), "too_many_resources"],
  ])("is unreadable, with nothing counted, when %s", async (_name, send, reason) => {
    const reading = await takeInventory(target, aws(send).ports, { now: () => NOW });
    expect(reading).toMatchObject({ outcome: "unreadable", reason, counts: { owned: 0, expired: 0, orphaned: 0, unknown: 0 }, report: { items: [] } });
    expect(JSON.stringify(reading)).not.toContain("not authorized");
  });

  it("is unreadable when the session is refused or Zenith's own records cannot be read", async () => {
    const { ports } = aws(() => empty);
    const refused = Object.assign(new Error("no"), { name: "CredentialDeniedError" });
    expect(await takeInventory(target, { ...ports, withObserveSession: () => Promise.reject(refused) })).toMatchObject({ outcome: "unreadable", reason: "session_refused" });
    expect(await takeInventory(target, { ...ports, records: () => Promise.reject(new Error("db")) })).toMatchObject({ outcome: "unreadable", reason: "read_failed" });
  });
});

it("repeats a good reading every 15 minutes and an unreadable one every 2", () => {
  const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
  expect(inventoryDue(undefined, NOW)).toBe(true);
  expect(inventoryDue({ outcome: "complete", observedAt: ago(14) }, NOW)).toBe(false);
  expect(inventoryDue({ outcome: "complete", observedAt: ago(15) }, NOW)).toBe(true);
  expect(inventoryDue({ outcome: "unreadable", observedAt: ago(1) }, NOW)).toBe(false);
  expect(inventoryDue({ outcome: "unreadable", observedAt: ago(2) }, NOW)).toBe(true);
  expect(inventoryDue({ outcome: "complete", observedAt: "never" }, NOW)).toBe(true);
});

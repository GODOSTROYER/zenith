import { afterEach, expect, it, vi } from "vitest";
import { AwsOwnershipCheck } from "@/app/(product)/platform/environments/[id]/aws-ownership-check";
import { button, click, flush, mount, text } from "../screens/platform/render";

afterEach(() => { vi.unstubAllGlobals(); });
const target = () => mount(<AwsOwnershipCheck workspaceId="fixture-space" environmentId="env-a" />);
function transport(reply: unknown) {
  const http = vi.fn().mockImplementation(async () => new Response(JSON.stringify(reply)));
  vi.stubGlobal("fetch", http);
  return http;
}
async function scan(host: HTMLElement) { click(button(host, "Check ownership")); await flush(); }
const initial = { dispatchEnabled: false, identity: "unconfirmed", ownership: null };

it("shows both hosting models as information, not selectors; no I/O until asked", async () => {
  const http = transport({ ...initial, reason: "choose_aws_ownership" });
  const el = target(), modes = el.querySelector('[aria-label="AWS hosting modes"]')!;
  expect(text(modes)).toContain("Your AWS account");
  expect(text(modes)).toContain("Zenith Managed");
  expect(modes.querySelector('button, a, input, select, [tabindex], [role="radio"]')).toBeNull();
  expect(text(el)).toContain("Not checked");
  expect(text(el)).not.toContain("Saved mode");
  expect(http).not.toHaveBeenCalled();
  await scan(el);
  expect(http).toHaveBeenCalledWith("/api/platform/v1/environments/env-a/aws-target-preflight", expect.objectContaining({
    cache: "no-store", credentials: "same-origin", headers: { "x-zenith-workspace": "fixture-space" },
  }));
  expect(text(el.querySelector('[role="status"]')!)).toContain("No host selected");
  expect(text(el)).not.toContain("Saved mode");
  expect(el.querySelectorAll("button")).toHaveLength(1);
  expect(button(el, "Check again")).toBeTruthy();
});

it.each([
  ["zenith-managed", "Zenith Managed", "managed_aws_runtime_not_bound", "Workload account unconfirmed"],
  ["customer-owned", "Your AWS account", "ownership_evidence_unavailable", "Records unavailable"],
])("distinguishes a configured %s mode from validated ownership", async (owner, label, reason, heading) => {
  transport({ ...initial, reason, ownership: owner });
  const el = target(); await scan(el);
  const cards = [...el.querySelectorAll("li")];
  expect(cards.filter(card => text(card).includes("Saved mode"))).toHaveLength(1);
  expect(text(cards.find(card => text(card).includes("Saved mode"))!)).toContain(label);
  expect(text(el.querySelector('[role="status"]')!)).toContain(heading);
  expect(text(el)).not.toContain("Ownership records match");
});

it("marks only identity as matched and makes no release action available", async () => {
  transport({ dispatchEnabled: false, identity: "matched_records", ownership: "customer-owned", reason: "identity_only_not_deployable" });
  const el = target(); await scan(el);
  expect(text(el.querySelector('[role="status"]')!)).toContain("Ownership records match");
  expect(text(el)).toContain("permissions, runtime and deployment are untested");
  expect(el.querySelectorAll("button")).toHaveLength(1);
});

it.each([
  { dispatchEnabled: true, identity: "matched_records", ownership: "customer-owned", reason: "identity_only_not_deployable" },
  { ...initial, reason: "identity_only_not_deployable" },
  { ...initial, identity: "matched_records", reason: "choose_aws_ownership" },
  { ...initial, identity: "matched_records", reason: "identity_only_not_deployable" },
  { ...initial, ownership: "unknown-mode", reason: "ownership_evidence_unavailable" },
])("fails closed on an inconsistent or unsupported claim", async payload => {
  transport(payload); const el = target(); await scan(el);
  expect(text(el.querySelector('[role="status"]')!)).toContain("Check unavailable");
  expect(text(el)).not.toContain("Ownership records match");
  expect(text(el)).not.toContain("Saved mode");
});

it("keeps new diagnostic reasons neutral and never echoes untrusted backend text", async () => {
  transport({ ...initial, ownership: "zenith-managed", reason: "future_diagnostic_field" });
  const el = target(); await scan(el);
  expect(text(el)).toContain("Ownership unconfirmed");
  expect(text(el)).not.toContain("future_diagnostic_field");
});

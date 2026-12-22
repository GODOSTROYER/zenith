import { afterEach, expect, it, vi } from "vitest";
import { AwsOwnershipCheck } from "@/app/(product)/platform/environments/[id]/aws-ownership-check";
import { button, click, flush, mount, text } from "../screens/platform/render";
afterEach(() => { vi.unstubAllGlobals(); });
it("only reads on request, targets the selected workspace, and reports a missing AWS binding without a deploy button", async () => {
  const http = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    reason: "managed_aws_runtime_not_bound", dispatchEnabled: false, identity: "unconfirmed", ownership: "zenith-managed",
  })));
  vi.stubGlobal("fetch", http);
  const host = mount(<AwsOwnershipCheck workspaceId="fixture-space" environmentId="env-a" />);
  expect(http).not.toHaveBeenCalled();
  click(button(host, "Check ownership")); await flush();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("not a confirmed AWS workload account");
  expect(http).toHaveBeenCalledWith("/api/platform/v1/environments/env-a/aws-target-preflight", expect.objectContaining({
    cache: "no-store", credentials: "same-origin", headers: { "x-zenith-workspace": "fixture-space" },
  }));
  expect([...host.querySelectorAll("button")].some(b => /deploy/i.test(b.textContent ?? ""))).toBe(false);
});
it("refuses an unexpected deployable response rather than rendering a success", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ dispatchEnabled: true, reason: "identity_only_not_deployable" }))));
  const host = mount(<AwsOwnershipCheck workspaceId="w" environmentId="e" />);
  click(button(host, "Check ownership")); await flush();
  expect(text(host)).toContain("couldn’t be completed");
});

import { beforeEach, expect, it, vi } from "vitest";
import { mount, rerender, text, click, button, type as typeInto, flush } from "../../screens/platform/render";
import { CloudAccountsScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/cloud-accounts-screen";
import { ScopedAwsConnectionFlow } from "@/app/(product)/platform/connections/aws/aws-flow";
import { carryCloudReturn, cloudReturn, workspaceAccountsHref } from "@/lib/view/cloud-return";
import { mfaReturnPath } from "@/lib/auth/mfa-navigation";
import { ApiError } from "@/lib/client/api";

const { state, mutation, read } = vi.hoisted(() => ({
  state: { path: "/workspace/cloud-accounts", query: "", ws: "w1", project: false, connected: false }, mutation: vi.fn(), read: vi.fn(),
}));
const projects = [
  { id: "proj-A", workspaceId: "w1", slug: "a", name: "Project Alpha" },
  { id: "proj-B", workspaceId: "w1", slug: "b", name: "Project Beta" },
  { id: "proj-X", workspaceId: "w2", slug: "a", name: "Other workspace" },
];
const environments = [
  { id: "env-1", projectId: "proj-A", name: "Production" },
  { id: "env-2", projectId: "proj-A", name: "Preview" },
  { id: "env-3", projectId: "proj-B", name: "Other project environment" },
];
const providers = [{ id: "aws", displayName: "AWS", availability: "available", regions: [] }];
const connection = { id: "conn-1", workspaceId: "w1", provider: "aws", label: "Sandbox", status: "connected", grantedPermissions: [], declaredPermissions: [] };
const scope = () => ({ workspace: { id: state.ws }, providers, projects, environments, role: "admin", connections: state.connected ? [connection] : [] });
const asUrl = (value: string) => new URL(value, "https://example.test");
const expected = { workspaceId: "w1", projectId: "proj-A", environmentId: "env-2" };
const search = (values = expected) => asUrl(workspaceAccountsHref(values)).searchParams;
const target = "/p/a/cloud-accounts?env=env-2";
const anchor = (root: HTMLElement, part: string) => [...root.querySelectorAll("a")].find(a => text(a).includes(part));
vi.mock("next/navigation", () => ({
  usePathname: () => state.path, useSearchParams: () => new URLSearchParams(state.query),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot: scope(), loading: false, refresh: vi.fn() }),
  useShellOptional: () => ({ boot: scope(), loading: false, refresh: vi.fn() }),
}));
vi.mock("@/components/shell/project-context", () => ({
  useProjectDataOptional: () => state.project ? {project: projects[0], selectedEnv: environments[0], selectedEnvId: environments[0].id} : null,
}));
vi.mock("@/lib/client/api", async (imp) => ({ ...(await imp<typeof import("@/lib/client/api")>()), useJson: (path: string) => {
  read(path); return { data: {connections: []}, refresh: vi.fn() };
} }));
vi.mock("@/app/(product)/platform/_lib/browser-api", () => ({browserMutation: mutation, mutationError: () => "Request failed."}));
beforeEach(() => { state.path = "/workspace/cloud-accounts"; state.query = ""; state.ws = "w1"; state.project = false; state.connected = false; read.mockClear(); mutation.mockReset(); });

it("resolves only a current workspace, project and environment tuple; stale and unknown members never pick a default", () => {
  expect(cloudReturn(search(), scope())?.href).toBe(target);
  expect(cloudReturn(search({...expected, projectId: "proj-B", environmentId: "env-3"}), scope())?.href).toBe("/p/b/cloud-accounts?env=env-3");
  for (const env of ["env-3", "removed"]) expect(cloudReturn(search({...expected, environmentId: env}), scope())?.href).toBe("/p/a/settings#environments");
  expect(cloudReturn(asUrl(workspaceAccountsHref({workspaceId:"w1", projectId:"proj-A"})).searchParams, scope())?.href).toBe("/p/a/settings#environments");
  for (const params of [search({...expected, workspaceId:"w2"}), search({...expected, projectId:"proj-X"}), search({...expected, projectId:"missing"}),
    new URLSearchParams("fromWorkspace=w1&fromProject=proj-A&fromEnv=env-2&fromEnv=env-1"),
    new URLSearchParams("fromWorkspace=w1&fromProject=https%3A%2F%2Fexample.test"), new URLSearchParams("returnTo=https://example.test")]) {
    expect(cloudReturn(params, scope())).toBeUndefined();
  }
  const result = cloudReturn(search(), scope());
  expect(carryCloudReturn("https://aws.example.test/console", result)).toBe("https://aws.example.test/console");
  expect(carryCloudReturn("/x?return=/elsewhere", result)).toBe("/x?return=/elsewhere");
});

it("workspace entry offers an explicit project target chooser; internal account/health links carry IDs but cannot assign an environment", () => {
  state.query = search().toString() + "&untrusted=ignored";
  const el = mount(<CloudAccountsScreen awsOnly />);
  expect(anchor(el,"Choose hosting for Project Alpha · Preview")?.getAttribute("href")).toBe(target);
  const setup = el.querySelector('a[href^="/platform/connections/aws"]')?.getAttribute("href");
  expect(setup && asUrl(setup).search).toBe("?"+search().toString());
  expect(anchor(el,"Connection health")?.getAttribute("href")).toBe("/workspace/cloud-accounts/health?"+search());
  expect(read.mock.calls.flat()).toEqual(["/api/platform/v1/connections?view=aws-picker&workspace=w1"]);
  expect(mutation).not.toHaveBeenCalled();
  state.connected = true;
  rerender(el,<CloudAccountsScreen awsOnly />);
  expect(el.querySelector('a[href^="/workspace/cloud-accounts/health/conn-1"]')?.getAttribute("href")).toBe("/workspace/cloud-accounts/health/conn-1?"+search());
  expect(text(el)).not.toContain("Use this account");
  state.ws = "w2";
  rerender(el,<CloudAccountsScreen awsOnly />);
  expect(anchor(el,"Choose hosting")).toBeUndefined();
  expect(anchor(el,"Connection health")?.getAttribute("href")).toBe("/workspace/cloud-accounts/health");
  expect(mutation).not.toHaveBeenCalled();
});

it("AWS setup and MFA keep the same validated internal handoff, but do not include it in provider/action input", async () => {
  state.path = "/platform/connections/aws"; state.query = search().toString();
  const el = mount(<ScopedAwsConnectionFlow workspaceId="w1" viewerRole="admin" />);
  expect(anchor(el,"Choose hosting for Project Alpha · Preview")?.getAttribute("href")).toBe(target);
  expect(mutation).not.toHaveBeenCalled();
  mutation.mockRejectedValueOnce(new ApiError("MFA required",403,"Open /account/mfa/challenge"));
  const label = [...el.querySelectorAll("label")].find(l=>text(l).startsWith("AWS account ID"))!;
  typeInto(document.getElementById(label.htmlFor) as HTMLInputElement,"123456789012");
  click(button(el,"Connect AWS")); await flush();
  expect(mutation).toHaveBeenCalledOnce();
  expect(mutation.mock.calls[0][2]).toMatchObject({actionId:"connection.createAws",input:{accountId:"123456789012"}});
  expect(JSON.stringify(mutation.mock.calls)).not.toContain("proj-A");
  const mfa = anchor(el,"Confirm with two-factor")?.getAttribute("href");
  expect(mfa && mfaReturnPath(asUrl(mfa).searchParams.get("next"))).toBe("/platform/connections/aws?"+search());
  state.ws = "w2"; rerender(el,<ScopedAwsConnectionFlow workspaceId="w1" viewerRole="viewer" />);
  expect(anchor(el,"Choose hosting")).toBeUndefined();
  expect(anchor(el,"current workspace")?.getAttribute("href")).toBe("/workspace/cloud-accounts");
  expect([...el.querySelectorAll("button")].some(b=>text(b)==="Connect AWS")).toBe(false);
});

it("a stale target query never renders project assignment controls for the silently selected fallback environment", () => {
  state.path="/p/a/cloud-accounts"; state.query="env=removed"; state.project=true; state.connected=true;
  const el = mount(<CloudAccountsScreen awsOnly />);
  expect(text(el)).toContain("The requested environment is unavailable");
  expect(el.querySelector('a[href^="/p/a/cloud-accounts/health/conn-1"]')).not.toBeNull();
  expect([...el.querySelectorAll("button")].some(b=>text(b).includes("Sandbox"))).toBe(false);
  expect(mutation).not.toHaveBeenCalled();
});

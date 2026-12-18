import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyManifest, type Environment } from "@/lib/domain/types";
import { RestoreScreen } from "@/app/(product)/p/[slug]/plan/drift/restore/restore-screen";
import EnvironmentComparePanel from "@/components/panels/environment-compare";
import RecoveryPanel from "@/components/panels/recovery";
import { VerifiedBackupsPanel } from "@/components/panels/backups/verified";
import type { ActionConfirmProps } from "@/components/screens/action-confirm";
import type { BackupResourcePage, PortabilityEvidence } from "@/lib/view/verified-backups";
import { bind, res, svc } from "../view/fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({
  confirm: vi.fn(), review: vi.fn(), set: vi.fn(), open: vi.fn(), refresh: vi.fn(),
  foreign: false, changed: false, historyError: false, evidenceError: false, observed: "r3",
}));
const service = svc("api");
const database = res("db", "postgres", { name: "ledger" });
const scope = { workspaceId: "w", projectId: "p", environmentId: "target" };
const at = "2026-12-17T02:00:00Z";
const resources: BackupResourcePage = { environmentId: scope.environmentId, rows: [
  { id: "platform-db", node: { address: "postgres/ledger", kind: "postgres", origin: [database.id], provider: "aws", ownership: "managed" } },
] };
const portability: PortabilityEvidence = { environmentId: scope.environmentId, truncated: false, restores: [], exports: [
  { ...scope, id: "export", operationId: "export-op", resourceId: "platform-db", address: "postgres/ledger", kind: "postgres",
    byteSize: 1024, contentDigest: "a".repeat(64), verifiedAt: at },
] };
const draft = { ...emptyManifest(), services: [service], resources: [database], bindings: [bind("b", service.id, database.id, "sql")] };
const revs = [
  { id: "r1", number: 1, projectId: "p", manifest: { ...emptyManifest(), services: [service] } },
  { id: "r2", number: 2, projectId: "p", manifest: draft },
  { id: "r3", number: 3, projectId: "p", manifest: draft },
];
const target = (): Pick<Environment, "id" | "projectId" | "name" | "class" | "connectionId" | "deployedRevisionId"> => ({
  id: "target", projectId: "p", name: "production", class: "production", connectionId: "connection",
  deployedRevisionId: state.changed ? "r2" : "r3",
});
const source = { id: "source", projectId: "p", name: "staging", class: "staging", deployedRevisionId: "r1" };
const connection = { id: "connection", workspaceId: "w", platformConnectionId: "link" } as NonNullable<Parameters<typeof VerifiedBackupsPanel>[0]["connection"]>;
const deployment = {
  id: "d", projectId: "p", environmentId: "target", status: "succeeded", revisionId: "r3", previousRevisionId: "r2", createdAt: at,
};
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams("node=api&field=replicas"),
}));
vi.mock("@/components/shell/use-project-href", () => ({ useProjectHref: () => (part: string) => "/" + part }));
vi.mock("@/components/shell/project-context", () => ({
  useProjectData: () => ({
    project: { id: "p", workspaceId: "w", name: "Atlas", workingManifest: draft }, selectedEnv: target(),
    selectedEnvId: "target", environments: [source, target()], revisions: revs, manifestHash: "hash", changesets: {}, deployments: [],
  }),
}));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot: { role: "admin" }, catalog: [] }),
  requiredRoleOf: (_: unknown, __: unknown, role: string) => role,
}));
vi.mock("@/components/canvas/use-panel-route", () => ({ usePanelRoute: () => ({ set: state.set, open: state.open }) }));
vi.mock("@/components/screens/action-confirm", () => ({
  ActionConfirm: (props: ActionConfirmProps) => { state.confirm(props); return <p data-testid="confirm">Existing confirmation</p>; },
  ErrorNote: () => <p>Read failed</p>,
}));
vi.mock("@/components/deploy/use-scoped-action-plan", () => ({
  useScopedActionPlan: (opts: unknown) => {
    state.review(opts);
    return { plan: { details: ["Affects only the selected review target."], summary: "Scoped plan", warnings: [], costDeltaUsd: 0, requiresApproval: true } };
  },
}));
vi.mock("@/components/panels/environment-compare/use-revision-manifests", () => ({
  useRevisionManifests: (_projectId: string, sourceId: string, targetId: string) => ({
    source: { ...revs.find(r => r.id === sourceId), projectId: state.foreign ? "foreign" : "p" },
    target: revs.find(r => r.id === targetId), loading: false,
  }),
}));
vi.mock("@/lib/client/api", () => ({
  useJson: (path?: string) => ({
    loading: false, refresh: state.refresh,
    error: path?.includes("/deployments") && state.historyError || path?.includes("/portability") && state.evidenceError ? { status: 503 } : undefined,
    data: path?.includes("/deployments") ? { deployments: [deployment] }
      : path?.includes("/resources") ? resources : path?.includes("/portability") ? portability
        : { revision: revs.find(r => r.id === path?.split("/").at(-1)) },
  }),
}));
vi.mock("@/components/screens/project-data", () => ({ useSelectedEnv: () => ({ env: target() }) }));
vi.mock("@/lib/client/plan-release-drift", () => ({
  useEnvironmentDrift: () => ({
    refresh: state.refresh,
    data: {
      revision: { id: state.observed, number: 3 }, simulated: true, provider: { id: "sandbox", displayName: "Sandbox" },
      items: [{ kind: "changed", nodeId: "api", nodeName: "API evidence", nodeKind: "web", fields: [{ field: "replicas", expected: "1", observed: "2" }] }],
    },
  }),
}));

let host: HTMLElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => {
  act(() => root.unmount()); host.remove();
  state.foreign = false; state.changed = false; state.historyError = false; state.evidenceError = false; state.observed = "r3";
  vi.clearAllMocks();
});
const render = (el: ReactElement) => act(() => root.render(el));
const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
const compare = () => render(<EnvironmentComparePanel params={{ from: "source", to: "target" }} close={() => {}} />);
const recovery = () => render(<RecoveryPanel params={{ service: "api" }} close={() => {}} />);

describe("existing scoped recovery and promotion paths", () => {
  it("compares the full revision and drops the old confirmation on target revision change", () => {
    compare();
    expect(host.textContent).toContain("Selective promotion stays disabled");
    expect(host.textContent).toContain("ledger");
    act(() => button("Review promotion")!.click());
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({
      actionId: "deploy.promote", scope: { projectId: "p", environmentId: "target" },
      input: { environmentId: "target", sourceEnvironmentId: "source", revisionId: "r1" }, typeToConfirm: "production",
    }));
    state.changed = true; compare();
    expect(host.querySelector("[data-testid=confirm]")).toBeNull();
  });

  it("refuses a comparison with a mismatched revision project", () => {
    state.foreign = true; compare();
    expect(button("Review promotion")?.disabled).toBe(true);
    expect(state.confirm).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("ledger");
  });

  it("preserves the recorded scoped rollback and removes the confirmed target after its history fails", () => {
    recovery();
    const radio = [...host.querySelectorAll("input[type=radio]")].find(r => r.parentElement?.textContent?.includes("Restore revision 2")) as HTMLInputElement;
    act(() => radio.click());
    expect(host.textContent).toContain("Recorded rollback target");
    act(() => button("Review restore")!.click());
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({
      actionId: "deploy.rollback", scope: { projectId: "p", environmentId: "target" },
      input: { environmentId: "target", toRevisionId: "r2" }, typeToConfirm: "production",
    }));
    state.historyError = true; recovery();
    expect(host.querySelector("[data-testid=confirm]")).toBeNull();
    expect(host.textContent).not.toContain("Recorded rollback target");
  });

  it("hides the drift fields when the observation names a previous deployed revision", () => {
    render(<RestoreScreen />);
    expect(host.textContent).toContain("API evidence");
    expect(host.textContent).toContain("Field-level restoration is not enabled");
    state.observed = "r2"; render(<RestoreScreen />);
    expect(host.textContent).toContain("The deployed revision changed");
    expect(host.textContent).not.toContain("API evidence");
    act(() => button("Check again")!.click());
    expect(state.refresh).toHaveBeenCalledOnce();
  });

  it("hides cached backup rows and their links when receipt authorization or revalidation fails", () => {
    const view = () => render(<VerifiedBackupsPanel connection={connection} params={{ resource: "db", view: "progress", backup: "export" }} close={() => {}} />);
    view();
    expect(host.textContent).toContain("Artifact readback recorded");
    expect(host.querySelector('a[href="/platform/operations/export-op"]')).not.toBeNull();
    state.evidenceError = true; view();
    expect(host.querySelector('a[href="/platform/operations/export-op"]')).toBeNull();
    expect(host.textContent).toContain("Authorized backup records could not be read");
    expect(button("Review test copy")).toBeUndefined();
  });
});

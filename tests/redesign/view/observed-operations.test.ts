import { describe, expect, it } from "vitest";
import { emptyManifest, type Actor, type AlertEvent, type AuditEvent, type Deployment, type Environment, type Revision } from "@/lib/domain/types";
import { recentDeployments } from "@/lib/server/workspace-home-estimate";
import { configuredBuild, exactAlert, latestAlertNotice, onlyPinnedCommit, recordedIncidentAssessment, recordedRestartHistory, recordedServiceVersion, recordedStop, revisionImages, singleRevisionCommit } from "@/lib/view/observed-operations";
import { findDeploymentApproval } from "@/lib/view/deploys-inspect";
import { svc, step } from "./fixtures";

const scope = { projectId: "p1", environmentId: "test1" };
const actor: Actor = { type: "user", id: "u", name: "Ari" };
const at = "2026-12-17T14:00:00Z";
const start = "2026-12-17T13:00:00Z";
const sha = "1234567890abcdef1234567890abcdef12345678";
const alert: AlertEvent = { ...scope, id: "e1", ruleId: "ru", firedAt: start, summary: "Readiness was below threshold", severity: "medium", detail: "One replica did not answer the simulator", simulated: true };
const audit: AuditEvent = { ...scope, id: "aud1", ts: at, workspaceId: "w1", actor, result: "ok", actionId: "ops.restartService", input: { serviceId: "web" }, summary: "Simulated restart" };
const revision: Revision = {
  id: "rev", projectId: scope.projectId, author: actor, createdAt: at, number: 4, message: "Edit web", manifest: {
    ...emptyManifest(), services: [
      svc("web", { source: { type: "git", repo: "team/app", ref: sha, dockerfile: "Web.Dockerfile", contextDir: "apps/web" } }),
      svc("img", { source: { type: "image", image: "registry.example:5000/team/api:v2" } }),
    ],
  },
};
const deployment: Deployment={ ...scope, id: "dep", revisionId: revision.id, status:"failed", steps:[step(1,"prepare","failed",undefined,"Build timed out")], outputs:[], estCostDeltaUsd:0, changeSummary:"Edit", actor, createdAt: at };

describe("dashboard observation uses scoped records, never example data", () => {
  it("chooses a recently closed scoped alert and does not invent a log entry", () => {
    const closed = { ...alert, resolvedAt: at, resolvedReason: "Rule turned off" };
    const prior = { ...alert, id: "older", resolvedAt: "2026-12-16T10:00:00Z" };
    expect(latestAlertNotice([alert, closed, { ...closed, id: "foreign", environmentId: "foreign" }], scope, at)).toEqual({
      id: "e1", title: "Alert closed", body: "Rule turned off", simulated: true,
    });
    expect(latestAlertNotice([alert, prior], scope, at)).toBeUndefined();
    expect(latestAlertNotice([closed], scope, "2026-12-17T13:59:59Z")).toBeUndefined();
  });
  it("matches the exact alert and limits the assessment to observed evidence", () => {
    expect(exactAlert(alert, scope, alert.id)).toBe(alert);
    expect(exactAlert(alert, scope, "unrecorded")).toBeUndefined();
    expect(exactAlert(alert, { ...scope, environmentId: "other" }, alert.id)).toBeUndefined();
    expect(exactAlert(alert, { ...scope, projectId: "other" }, alert.id)).toBeUndefined();
    expect(recordedIncidentAssessment(alert)).toMatchObject({ evidence: alert.detail, simulated: true });
    expect(recordedIncidentAssessment(alert).summary).toContain("does not establish a cause");
  });
  it("records audited simulator actions but never infers site crashes or counts a failed operation", () => {
    const histories = recordedRestartHistory([
      audit, { ...audit, id: "failed", result: "error" }, { ...audit, id: "wrong-id", input: { serviceId: "api" } },
      { ...audit, id: "wrong-environment", environmentId: "other" }, { ...audit, id: "wrong-project", projectId: "other" },
      { ...audit, id: "before", ts: start },
    ], scope, "web");
    expect(histories).toEqual([{ id: "aud1", at, by: "Ari", simulated: true }, { id: "before", at: start, by: "Ari", simulated: true }]);
  });
  it("shows configured Dockerfile/context without inferring an unapproved command", () => {
    expect(configuredBuild({ type: "git", repo: "team/app", ref: sha })).toEqual({ dockerfile: "Dockerfile", context: ".", explicitDockerfile: false });
    expect(configuredBuild({ type: "git", repo: "team/app", ref: sha, dockerfile: "Web.Dockerfile", contextDir: "apps/web" })).toEqual({
      dockerfile: "Web.Dockerfile", context: "apps/web", explicitDockerfile: true,
    });
    expect(configuredBuild({ type: "image", image: "example/web" })).toBeNull();
  });
  it("labels the immutable revision's configured version and commit, not another project or mutable ref", () => {
    expect(recordedServiceVersion(revision, "p1", "img")).toEqual({ kind: "image tag", label: "v2" });
    expect(recordedServiceVersion(revision, "p1", "web")).toEqual({ kind: "configured commit", label: sha });
    expect(recordedServiceVersion(revision, "p1", "not-deployed")).toBeNull();
    expect(recordedServiceVersion(revision, "foreign", "web")).toBeNull();
    expect(revisionImages(revision)).toEqual(["registry.example:5000/team/api:v2"]);
    expect(singleRevisionCommit(revision, "p1")).toEqual({ sha, repository: "team/app" });
    expect(singleRevisionCommit(revision, "foreign")).toBeNull();
    expect(onlyPinnedCommit({ ...emptyManifest(), services: [
      svc("web", { source: { type: "git", repo: "team/app", ref: "main" } }),
    ] })).toBeNull();
    expect(onlyPinnedCommit({ ...emptyManifest(), services: [
      svc("web", { source: { type: "git", repo: "team/app", ref: sha } }),
      svc("other", { source: { type: "git", repo: "team/other", ref: "a".repeat(40) } }),
    ] })).toBeNull();
  });
  it("keeps the exact approval timestamp and describes only that deployment's failure", () => {
    const approved = { ...audit, actionId: "deploy.approve", input: { deploymentId: deployment.id } };
    expect(findDeploymentApproval([{ ...approved, projectId: "foreign" }, { ...approved, environmentId: "other" }, approved], deployment)?.ts).toBe(at);
    expect(findDeploymentApproval([{ ...approved, input: { deploymentId: "other" } }], deployment)).toBeUndefined();
    expect(recordedStop(deployment, deployment)).toMatchObject({ phase: "prepare", reason: "Build timed out" });
    expect(recordedStop(deployment, { ...scope, id: "other" })).toBeNull();
    expect(recordedStop(deployment, { ...scope, id: deployment.id, environmentId: "other" })).toBeNull();
    expect(recordedStop({ ...deployment, status: "succeeded" }, deployment)).toBeNull();
  });
  it("does not reveal a foreign environment or revision name through workspace recent deployments", () => {
    const environments = [{ id: "test1", projectId: "p1", name: "staging", class: "staging" }, { id: "foreign", projectId: "p2", name: "private", class: "production" }] as Environment[];
    const rows = recentDeployments({ environments,
      revisions: [revision, { ...revision, id: "private", projectId: "p2", number: 42 }],
      deployments: [deployment, { ...deployment, id: "bad", environmentId: "foreign" },
        { ...deployment, id: "bad2", projectId: "p2" }, { ...deployment, id: "bad3", revisionId: "private" }],
    }, [{ id: "p1", name: "Test", slug: "test" }]);
    expect(rows.map(x => [x.id, x.envName, x.revisionNumber])).toEqual([["dep", "staging", 4], ["bad3", "staging", null]]);
  });
});

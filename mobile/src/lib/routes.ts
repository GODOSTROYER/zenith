/**
 * Every in-app destination, in one place. Screens navigate with
 * `router.push(routes.project(id))` or `<Link href={routes.project(id)}>` and
 * never hand-write a path, so a route can move without a hunt.
 */
import type { Href } from "expo-router";

const h = (path: string) => path as Href;

export const routes = {
  welcome: () => h("/welcome"),
  /** modal: connect to a Zenith server */
  connect: () => h("/connect"),

  overview: () => h("/overview"),
  projects: () => h("/projects"),
  navigator: (projectId?: string) => h(projectId ? `/navigator?projectId=${projectId}` : "/navigator"),
  activity: () => h("/activity"),
  account: () => h("/account"),

  /** sheet: pick a blueprint and create a project */
  newProject: () => h("/new-project"),
  /** modal: search projects, services, environments */
  search: () => h("/search"),

  project: (projectId: string, environmentId?: string) =>
    h(`/project/${projectId}${environmentId ? `?environmentId=${encodeURIComponent(environmentId)}` : ""}`),
  system: (projectId: string, environmentId?: string) => h(`/project/${projectId}/system${environmentId ? `?environmentId=${environmentId}` : ""}`),
  /** sheet: inspect one service / resource / route of the system */
  node: (projectId: string, nodeId: string, environmentId?: string) => h(`/project/${projectId}/node/${nodeId}${environmentId ? `?environmentId=${environmentId}` : ""}`),
  /** modal: plan review → confirm. `rollbackTo` plans a rollback to that revision instead. */
  deploy: (projectId: string, environmentId: string, rollbackTo?: string) => h(`/project/${projectId}/deploy?environmentId=${environmentId}${rollbackTo ? `&rollbackTo=${rollbackTo}` : ""}`),
  deploys: (projectId: string, environmentId?: string) => h(`/project/${projectId}/deploys${environmentId ? `?environmentId=${environmentId}` : ""}`),
  /** live progress, then the "Live." panel, then the record */
  deployment: (deploymentId: string) => h(`/deployment/${deploymentId}`),
  revisions: (projectId: string) => h(`/project/${projectId}/revisions`),
  revision: (revisionId: string) => h(`/revision/${revisionId}`),
  observe: (projectId: string, environmentId?: string) => h(`/project/${projectId}/observe${environmentId ? `?environmentId=${environmentId}` : ""}`),
  logs: (projectId: string, environmentId: string, serviceId?: string) => h(`/project/${projectId}/logs?environmentId=${environmentId}${serviceId ? `&serviceId=${serviceId}` : ""}`),
  cost: (projectId: string, environmentId?: string) => h(`/project/${projectId}/cost${environmentId ? `?environmentId=${environmentId}` : ""}`),
  security: (projectId: string) => h(`/project/${projectId}/security`),
  source: (projectId: string) => h(`/project/${projectId}/source`),
  projectActivity: (projectId: string) => h(`/project/${projectId}/activity`),
  projectSettings: (projectId: string) => h(`/project/${projectId}/settings`),

  approvals: () => h("/approvals"),
  /** sheet: one approval, with approve / reject */
  approval: (approvalId: string) => h(`/approval/${approvalId}`),
  alerts: () => h("/alerts"),
  navigatorRun: (runId: string) => h(`/navigator-run/${runId}`),

  workspace: () => h("/workspace"),
  connections: () => h("/connections"),
  connection: (connectionId: string) => h(`/connection/${connectionId}`),
  appearance: () => h("/appearance"),
  about: () => h("/about"),
} as const;

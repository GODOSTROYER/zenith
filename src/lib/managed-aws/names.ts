/**
 * Names of everything one managed environment owns in the shared workload account.
 *
 * The customer convention `zenith-<environmentId>-…` is not used: ids of different length can be prefixes of one another,
 * and a shared account cannot accept that overlap. The key here is fixed width and covers target, workspace and
 * environment, so no name pattern of one environment can match another's.
 */
import { createHash } from "node:crypto";
import { TAG_ENVIRONMENT, TAG_MANAGED, TAG_WORKSPACE } from "@/lib/credentials/aws/naming";
import { ManagedAwsError } from "./errors";

export const MANAGED_KEY_PATTERN = /^zmt-[0-9a-f]{20}$/;
export const TAG_KEY = "zenith:key";
export const TAG_TARGET = "zenith:target";
export const TAG_PROJECT = "zenith:project";
export const MANAGED_ROLE_PATH = "/zenith-managed/";

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

export interface ManagedScope {
  workspaceId: string;
  projectId: string;
  environmentId: string;
}

export function managedKey(managedTargetId: string, scope: Pick<ManagedScope, "workspaceId" | "environmentId">): string {
  for (const id of [managedTargetId, scope.workspaceId, scope.environmentId]) {
    if (typeof id !== "string" || !ID.test(id)) throw new ManagedAwsError("invalid_input", "An identifier cannot be used to name managed resources.");
  }
  return `zmt-${createHash("sha256").update(JSON.stringify([managedTargetId, scope.workspaceId, scope.environmentId])).digest("hex").slice(0, 20)}`;
}

export interface ManagedNames {
  readonly key: string;
  readonly cluster: string;
  readonly service: string;
  readonly appFamily: string;
  readonly buildFamily: string;
  /** execution role of the running app: its image, its secrets, its logs */
  readonly runRole: string;
  /** execution role of the builder: the builder image and the build log, nothing else */
  readonly buildRole: string;
  readonly securityGroup: string;
  readonly repository: string;
  readonly appLogGroup: string;
  readonly buildLogGroup: string;
  readonly secretPrefix: string;
  readonly buildPrefix: string;
  targetGroup(port: number): string;
}

export function managedNames(key: string): ManagedNames {
  if (!MANAGED_KEY_PATTERN.test(key)) throw new ManagedAwsError("invalid_input", "The managed environment key is malformed.");
  return Object.freeze({
    key,
    cluster: key,
    service: key,
    appFamily: `${key}-app`,
    buildFamily: `${key}-build`,
    runRole: `${key}-run`,
    buildRole: `${key}-build`,
    securityGroup: `${key}-app`,
    repository: `zenith-managed/${key}`,
    appLogGroup: `/zenith-managed/${key}/app`,
    buildLogGroup: `/zenith-managed/${key}/build`,
    secretPrefix: `zenith-managed/${key}/`,
    buildPrefix: `builds/${key}/`,
    // At most 32 characters. The port is part of the name because changing it replaces the group.
    targetGroup: (port: number) => `${key}-p${port}`,
  });
}

export const managedTags = (managedTargetId: string, scope: ManagedScope): Record<string, string> => ({
  [TAG_MANAGED]: "true",
  [TAG_WORKSPACE]: scope.workspaceId,
  [TAG_PROJECT]: scope.projectId,
  [TAG_ENVIRONMENT]: scope.environmentId,
  [TAG_TARGET]: managedTargetId,
  [TAG_KEY]: managedKey(managedTargetId, scope),
});

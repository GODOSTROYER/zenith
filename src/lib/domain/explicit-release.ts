/** The legacy action, event and approval surfaces never own an explicit release. */
export const EXPLICIT_RELEASE_ONLY = "Open this release in Deploys to review its current status and available actions.";
export function isExplicitRelease(input: unknown): boolean {
  return !!input && typeof input === "object" && "executionProtocol" in input && input.executionProtocol === "explicit-v1";
}
export const explicitReleaseRefusal = () => ({ok:false as const,summary:"Use the reviewed release.",error:EXPLICIT_RELEASE_ONLY});
export const explicitReleaseBlocked = () => ({summary:"Use the reviewed release.",blocked:EXPLICIT_RELEASE_ONLY,
  details:[],warnings:[],costDeltaUsd:0,risk:"high" as const,requiresApproval:false});

/** Worker-private custody receipt. No fixture, browser, digest alone, or guest-reported SUCCESS is authority. */
export interface IsolatedArtifactReceipt {
  mode:"zenith-managed"|"customer-owned";
  workspaceId:string; projectId:string; environmentId:string; deploymentId:string; revisionId:string; operationId:string;
  repositoryId:string; grantId:string; grantVersion:number; commitSha:string; root:string; dockerfile:string;
  archiveDigest:string; contextDigest:string; sourceVersion:string;
  reviewDigest:string; targetDigest:string; builderPolicyDigest:string; builderProfile:string; builderIdentity:string;
  jobId:string; destructionId:string; accountId:string; region:string; repositoryArn:string; repositoryUri:string;
  imageDigest:string; platform:"linux/amd64"; publicationId:string; observedAt:string;
}
export const OCI_MANIFEST="application/vnd.oci.image.manifest.v1+json";
export const OCI_INDEX="application/vnd.oci.image.index.v1+json";
export const OCI_CONFIG="application/vnd.oci.image.config.v1+json";
export const OCI_LAYER="application/vnd.oci.image.layer.v1.tar";
export const OCI_GZIP=OCI_LAYER+"+gzip";

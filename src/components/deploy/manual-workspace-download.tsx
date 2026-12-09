"use client";
/** STUB: replaced by the manual-export work. Downloads the OpenTofu workspace Zenith would apply. */
export function ManualWorkspaceDownload({ environmentId, environmentName }: { environmentId: string; environmentName: string }) {
  return <a href={`/api/environments/${encodeURIComponent(environmentId)}/workspace`} download>{`Download OpenTofu workspace for ${environmentName}`}</a>;
}

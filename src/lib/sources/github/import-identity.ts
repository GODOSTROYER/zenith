/** Stable input used by both server idempotency and the read-only draft preview. */
export const githubImportIdentity = (projectId: string, bindingId: string, branch: string, root: string) =>
  JSON.stringify([projectId, bindingId, branch, root]);

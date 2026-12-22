/** The native recovery epoch is assigned by PostgreSQL, never by an activity, client or restored receipt. */
export function explicitWorkflowId(operationId: string, epoch: number): string {
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(operationId) || !Number.isSafeInteger(epoch) || epoch < 0 || epoch > 9000)
    throw new Error("Invalid native workflow identity.");
  return `op-${operationId}${epoch > 0 ? `-e${epoch}` : ""}`;
}

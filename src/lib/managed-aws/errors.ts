/** Every refusal of the Zenith Managed AWS path. Messages are fixed text: no provider payloads, no other tenant's ids. */
export type ManagedAwsErrorCode =
  | "disabled"
  | "not_configured"
  | "binding_refused"
  | "grant_refused"
  | "session_refused"
  | "ownership_conflict"
  | "invalid_input"
  | "build_refused"
  | "artifact_refused"
  | "readback_failed"
  | "host_conflict";

export class ManagedAwsError extends Error {
  constructor(readonly code: ManagedAwsErrorCode, message: string) {
    super(message);
    this.name = "ManagedAwsError";
  }
}

/**
 * Why a running environment has no logs or health to show, as data.
 *
 * Only the Sandbox has a generator. Every other provider either answers from a
 * real source or returns one of these, so a screen never has to guess whether
 * an empty panel means "quiet", "not connected" or "refused".
 */
export const SIGNAL_CODES = [
  "not_deployed", "connection_missing", "connection_revoked", "provider_unsupported", "not_recorded",
  "no_data_yet", "access_refused", "throttled", "failed",
] as const;
export type SignalCode = (typeof SIGNAL_CODES)[number];

export interface SignalUnavailable {
  code: SignalCode;
  message: string;
  fix: string;
  /** a later read may answer without anyone changing anything */
  retryable: boolean;
}

export type SignalKind = "logs" | "health" | "metrics";
const NOUN: Record<SignalKind, string> = { logs: "Logs", health: "Health", metrics: "Metrics" };
const THEM: Record<SignalKind, string> = { logs: "them", health: "it", metrics: "them" };
const VERB: Record<SignalKind, string> = { logs: "are", health: "is", metrics: "are" };

/** One wording per state. `provider` is a display name; provider error text never enters here. */
export function signalUnavailable(kind: SignalKind, code: SignalCode, provider = "This provider"): SignalUnavailable {
  const what = `${NOUN[kind]} ${VERB[kind]} not available`;
  const one = (message: string, fix: string, retryable = false): SignalUnavailable => ({ code, message, fix, retryable });
  switch (code) {
    case "not_deployed":
      return one(`${what}: nothing is deployed here.`, "Deploy a revision to this environment.");
    case "connection_missing":
      return one(`${what}: this environment has no cloud connection.`, "Choose a connection for it in Settings, Environments.");
    case "connection_revoked":
      return one(`${what}: the ${provider} connection was revoked or is not verified.`, "Reconnect the account under Connections, then reload.");
    case "provider_unsupported":
      return one(`${what}: Zenith does not collect ${THEM[kind]} from ${provider} yet.`, `Check ${THEM[kind]} in ${provider} directly.`);
    case "not_recorded":
      return one(`${what}: Zenith has no record of what ${provider} runs for this service.`, "Deploy the environment again so its resources are recorded.");
    case "no_data_yet":
      return one(kind === "logs" ? `No logs yet: ${provider} answered, and this service has written nothing in this window.`
        : `${NOUN[kind]}: ${provider} answered, and has no readings yet.`, "Wait a minute, or choose a longer time range.", true);
    case "access_refused":
      return one(`${what}: ${provider} refused the read.`, "Check that the connection's observe role still has its read permissions.");
    case "throttled":
      return one(`${what} right now: ${provider} is limiting reads.`, "Zenith tries again on its own. Nothing is wrong with your service.", true);
    case "failed":
      return one(`${what}: the read from ${provider} failed.`, "Try again. This does not change your deployment.", true);
  }
}

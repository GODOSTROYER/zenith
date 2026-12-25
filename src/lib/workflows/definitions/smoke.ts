/** New workflow type: proves a worker polls and completes work. It writes nothing and reaches no store, cloud or network. */
import { ApplicationFailure, proxyActivities, sleep } from "@temporalio/workflow";

export const SMOKE_CONTRACT = "zenith.smoke.v1";
/** Upper bound of the optional wait, so a smoke run can never linger. */
export const SMOKE_MAX_HOLD_SECONDS = 600;

export interface SmokeProbeInput {
  contract: typeof SMOKE_CONTRACT;
  /** 32 lowercase hex characters chosen by the caller and echoed back */
  nonce: string;
}
export interface SmokeInput extends SmokeProbeInput {
  /** wait this long before the probe, so an operator can restart the server or worker meanwhile */
  holdSeconds?: number;
}
export interface SmokeResult extends SmokeProbeInput {
  /** identity of the worker that ran the probe */
  worker: string;
}
export interface SmokeActivities {
  smokeProbe(input: SmokeProbeInput): Promise<SmokeResult>;
}

const { smokeProbe } = proxyActivities<SmokeActivities>({
  startToCloseTimeout: "10s",
  retry: { maximumAttempts: 3 },
});

const invalid = (what: string): ApplicationFailure => ApplicationFailure.nonRetryable(`Smoke ${what} is invalid.`, "SmokeContractInvalid");

export async function smokeWorkflow(input: SmokeInput): Promise<SmokeResult> {
  if (!input || typeof input !== "object" || Object.keys(input).some(key => !["contract", "nonce", "holdSeconds"].includes(key))
    || input.contract !== SMOKE_CONTRACT || typeof input.nonce !== "string" || !/^[a-f0-9]{32}$/.test(input.nonce)) throw invalid("input");
  const { contract, nonce, holdSeconds } = input;
  if (holdSeconds !== undefined) {
    if (!Number.isInteger(holdSeconds) || holdSeconds < 1 || holdSeconds > SMOKE_MAX_HOLD_SECONDS) throw invalid("input");
    await sleep(holdSeconds * 1000);
  }
  const result = await smokeProbe({ contract, nonce });
  if (result?.contract !== contract || result.nonce !== nonce || typeof result.worker !== "string" || !result.worker) throw invalid("result");
  return { contract, nonce, worker: result.worker };
}

/** The smoke probe. It only echoes its input: keep it free of any store, provider or network import. */
import type { SmokeActivities } from "./definitions/smoke";

export function createSmokeActivities(workerIdentity: string): SmokeActivities {
  return { smokeProbe: async ({ contract, nonce }) => ({ contract, nonce, worker: workerIdentity }) };
}

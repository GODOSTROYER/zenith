/** Bounded retry for read-only AWS calls made while collecting release evidence. */
import type { AwsSession } from "@/lib/credentials/types";
import type { DriverContext } from "@/lib/drivers/types";
import { classifyAwsError, type AwsFailure } from "@/lib/providers/aws/drivers/shared";
import { sleep as realSleep } from "@/lib/providers/aws/drivers/compute/support/sdk";

export type AwsEvidenceContext = DriverContext<AwsSession>;
export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

export interface EvidenceTiming {
  /** attempts for one throttled call (default 4) */
  throttleAttempts?: number;
  throttleBaseMs?: number;
  /** how often an unsettled reading is taken again (default 5, 3 s apart) */
  settleAttempts?: number;
  settleIntervalMs?: number;
  sleep?: Sleep;
}

/** A read that could not be completed. Its text is a classified provider code, never a raw message. */
export class EvidenceUnavailable extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false) {
    super(message);
    this.name = "EvidenceUnavailable";
  }
}

const unavailable = (what: string, f: AwsFailure): EvidenceUnavailable => {
  const code = f.kind === "inaccessible" ? "access_denied" : f.kind === "throttled" ? "throttled" : f.kind === "missing" ? "not_found" : "read_failed";
  return new EvidenceUnavailable(code, `${what} could not be read (${code}).`, f.kind === "throttled" || f.kind === "error");
};

/** Run one read; back off when throttled; anything still failing becomes `EvidenceUnavailable`. Aborts propagate. */
export async function read<T>(ctx: AwsEvidenceContext, what: string, timing: EvidenceTiming, fn: () => Promise<T>): Promise<T> {
  const attempts = Math.max(1, timing.throttleAttempts ?? 4);
  for (let n = 1; ; n++) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof EvidenceUnavailable) throw error;
      const f = classifyAwsError(error, ctx.signal);
      if (f.kind === "aborted") throw error;
      if (f.kind !== "throttled" || n >= attempts) throw unavailable(what, f);
      await (timing.sleep ?? realSleep)((timing.throttleBaseMs ?? 500) * 2 ** (n - 1), ctx.signal);
    }
  }
}

export const pause = (ctx: AwsEvidenceContext, timing: EvidenceTiming): Promise<void> => (timing.sleep ?? realSleep)(timing.settleIntervalMs ?? 3000, ctx.signal);

/**
 * The session object that shared execution code receives for a managed AWS environment.
 *
 * It names the account and nothing more: asking it for a client or for credentials throws. Code written for a customer's
 * account can therefore never act in the shared one by accident; managed code takes the operation out of it instead.
 */
import type { AwsSession, ProviderSession } from "@/lib/credentials/types";
import { ManagedAwsError } from "./errors";
import type { ManagedOperation } from "./session";

const operations = new WeakMap<object, ManagedOperation>();
const refuse = (): never => { throw new ManagedAwsError("session_refused", "This step does not support Zenith Managed AWS environments."); };

export function managedFacade(op: ManagedOperation, expiresAt: string): AwsSession {
  const { workloadAccountId: accountId, region } = op.target.config;
  const session: AwsSession = Object.freeze({ provider: "aws" as const, accountId, region, expiresAt, transport: "direct" as const, client: refuse, childProcessEnv: refuse });
  operations.set(session, op);
  return session;
}

export const managedOperationOf = (session: ProviderSession | undefined): ManagedOperation | undefined =>
  session && typeof session === "object" ? operations.get(session) : undefined;

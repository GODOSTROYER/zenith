import type { ServerProbe } from "@/lib/types";
import type { ZenithClient } from "../contract";

/** Replaced by the remote-client work package. */
export function createRemoteClient(_options: { baseUrl: string }): ZenithClient {
  throw new Error("RemoteClient not implemented yet");
}

/** Checks a server URL before the session switches to it. Never throws; reports `ok: false` with a message. */
export async function probeServer(_baseUrl: string): Promise<ServerProbe> {
  return { ok: false, authConfigured: false, signedIn: false, message: "Not implemented yet" };
}

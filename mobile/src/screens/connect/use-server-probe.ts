import { useMutation } from "@tanstack/react-query";

import { probeServer } from "@/lib/client/remote";
import { haptic } from "@/lib/haptics";
import type { ServerProbe } from "@/lib/types";

/** What a check found, in the three cases the screen tells apart. Always carries the URL that was checked. */
export type ProbeOutcome =
  | { kind: "usable"; url: string; localMode: boolean }
  | { kind: "sign-in"; url: string; message?: string }
  | { kind: "unreachable"; url: string; message?: string };

function classify(url: string, probe: ServerProbe): ProbeOutcome {
  // A server that asks for sign-in cannot be used from the phone yet, whether or not the probe calls that "ok".
  if (probe.authConfigured && !probe.signedIn) return { kind: "sign-in", url, message: probe.message };
  if (probe.ok) return { kind: "usable", url, localMode: !probe.authConfigured };
  return { kind: "unreachable", url, message: probe.message };
}

/**
 * Checks a normalised server URL before the session switches to it. The newest
 * check wins; an older answer that arrives late is dropped. One haptic per
 * check, when the answer lands.
 */
export function useServerProbe() {
  const mutation = useMutation({
    mutationFn: async (url: string): Promise<ProbeOutcome> => {
      try {
        return classify(url, await probeServer(url));
      } catch (error) {
        return { kind: "unreachable", url, message: error instanceof Error ? error.message : undefined };
      }
    },
    onSuccess: (outcome) => {
      if (outcome.kind === "usable") haptic.success();
      else if (outcome.kind === "sign-in") haptic.warning();
      else haptic.error();
    },
  });
  return { check: (url: string) => mutation.mutate(url), checking: mutation.isPending, outcome: mutation.data ?? null };
}

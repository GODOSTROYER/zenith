import { CircleCheck, Lock } from "lucide-react-native";
import { View } from "react-native";

import { Button, Callout, ErrorNote } from "@/components/ui";
import { ZenithError } from "@/lib/client/contract";
import { useTheme } from "@/theme";

import { isLoopback } from "./server-url";
import type { ProbeOutcome } from "./use-server-probe";

const SIGN_IN_FALLBACK = "Signing in from the mobile app is not available yet. Use Zenith on the web for this server.";

function fixFor(url: string): string {
  if (isLoopback(url) && process.env.EXPO_OS !== "web") {
    return "On a phone, localhost is the phone itself. Use the network address of the computer running Zenith, with port 3400, and keep this phone on the same network.";
  }
  return "Check that the server is running and listening on port 3400, that the address is the computer's network address, and that this phone is on the same network.";
}

/**
 * What the last check found, said plainly: a calm note when the server can be
 * used, the server's own message when it asks for sign-in, and the fix when
 * nothing answered.
 */
export function ProbeResult({ outcome, replaces, onExploreDemo }: { outcome: ProbeOutcome; /** what using this server would replace, e.g. "the demo workspace" */ replaces?: string; /** offered when the server cannot be used and there is no session yet */ onExploreDemo?: () => void }) {
  const t = useTheme();

  if (outcome.kind === "usable") {
    const answered = outcome.localMode ? `${outcome.url} answered in local mode, so no sign-in is needed.` : `${outcome.url} answered.`;
    return <Callout tone="ok" icon={CircleCheck} title="Server found" body={replaces ? `${answered} Using it replaces ${replaces} on this phone.` : answered} />;
  }

  if (outcome.kind === "sign-in") {
    return (
      <View style={{ gap: t.space.md }}>
        <Callout tone="info" icon={Lock} title="This server asks for sign-in" body={outcome.message ?? SIGN_IN_FALLBACK} />
        {onExploreDemo ? <Button title="Explore the demo workspace" variant="secondary" full onPress={onExploreDemo} testID="connect-explore-demo" /> : null}
      </View>
    );
  }

  return <ErrorNote title="Could not reach the server" error={new ZenithError(outcome.message ?? `Nothing answered at ${outcome.url}.`, 0, fixFor(outcome.url))} />;
}

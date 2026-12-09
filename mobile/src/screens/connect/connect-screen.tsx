import { Stack, useRouter, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Keyboard } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { type CSSAnimationKeyframes } from "react-native-reanimated";

import { Button, Field, Input, Row, RowGroup, Screen, Section } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { routes } from "@/lib/routes";
import { useSession } from "@/lib/session";
import { ease, useTheme } from "@/theme";

import { ProbeResult } from "./probe-result";
import { normaliseServerUrl, SERVER_URL_EXAMPLE } from "./server-url";
import { useServerProbe } from "./use-server-probe";

const HINT = "A Zenith server started with npm run dev listens on port 3400. Use the network address of the computer it runs on, and keep this phone on the same network.";

/** A result arrives by fading in; opacity only, so it is the same under reduced motion. */
const appear: CSSAnimationKeyframes = { from: { opacity: 0 }, to: { opacity: 1 } };

/**
 * Connect a server (modal). Focal point: the address field and the one action
 * under it. The action is "Check connection" until a check says the server can
 * be used; then it becomes "Use this server". Editing the address puts it back,
 * so the button never acts on an address that was not checked.
 */
export function ConnectScreen() {
  const t = useTheme();
  const router = useRouter();
  const { session, connect, startDemo, signOut } = useSession();
  const probe = useServerProbe();

  const [draft, setDraft] = useState("");
  /** validation speaks only after the user has asked for a check */
  const [asked, setAsked] = useState(false);
  /** set once this screen has changed the session; leaving waits for the session to say so */
  const [leaving, setLeaving] = useState<"in" | "out" | null>(null);

  const address = normaliseServerUrl(draft);
  // A result belongs to the address it was checked against. Edit the field and it no longer applies.
  const outcome = probe.outcome && address.ok && probe.outcome.url === address.url ? probe.outcome : null;
  const usable = outcome?.kind === "usable" ? outcome : null;
  const invalid = asked && !address.ok ? address.reason : undefined;

  useEffect(() => {
    const arrived = leaving === "in" && session.mode !== "none";
    const left = leaving === "out" && session.mode === "none";
    if (!arrived && !left) return;
    const destination: Href = arrived ? routes.overview() : routes.welcome();
    if (router.canDismiss()) router.dismissAll();
    router.replace(destination);
  }, [leaving, session.mode, router]);

  const check = () => {
    setAsked(true);
    if (!address.ok || probe.checking) return;
    Keyboard.dismiss();
    probe.check(address.url);
  };

  const adoptServer = () => {
    if (!usable) return;
    connect(usable.url);
    setLeaving("in");
  };

  const exploreDemo = () => {
    startDemo();
    setLeaving("in");
  };

  const disconnect = () => {
    haptic.tap();
    signOut();
    setLeaving("out");
  };

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace(session.mode === "none" ? routes.welcome() : routes.overview());
  };

  // iOS presents this as a page sheet with no back control; elsewhere the header's own back button closes it.
  const needsClose = process.env.EXPO_OS === "ios" || !router.canGoBack();
  const replaces = session.mode === "demo" ? "the demo workspace" : session.mode === "remote" && usable && usable.url !== session.serverUrl ? session.serverUrl : undefined;

  return (
    <Screen scroll={false} padded={false}>
      <Stack.Screen
        options={{
          title: "Connect a server",
          headerRight: needsClose ? () => <Button title="Close" variant="ghost" size="sm" onPress={close} testID="connect-close" /> : undefined,
        }}
      />
      {/* On iOS the sheet's status bar sits over the dimmed screen behind it; elsewhere it sits on the themed header. */}
      <StatusBar style={process.env.EXPO_OS === "ios" || t.dark ? "light" : "dark"} />
      <KeyboardAwareScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        // keeps the hint and the action under the field clear of the keyboard, not just the caret
        bottomOffset={t.space.huge * 3}
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl, gap: t.space.xl }}>
        {session.mode === "remote" ? (
          <Section title="Connected" footnote="Disconnecting returns this app to the welcome screen. Nothing changes on the server.">
            <RowGroup>
              <Row title={session.serverUrl} subtitle="This app reads from this server" />
              <Row title="Disconnect" destructive chevron={false} onPress={disconnect} testID="connect-disconnect" />
            </RowGroup>
          </Section>
        ) : null}

        <Field label={session.mode === "remote" ? "Another server" : "Server address"} hint={HINT} error={invalid}>
          <Input
            value={draft}
            onChangeText={setDraft}
            mono
            invalid={!!invalid}
            placeholder={SERVER_URL_EXAMPLE}
            accessibilityLabel="Server address"
            keyboardType="url"
            inputMode="url"
            textContentType="URL"
            autoComplete="url"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            clearButtonMode="while-editing"
            returnKeyType="go"
            onSubmitEditing={usable ? adoptServer : check}
            testID="connect-address"
          />
        </Field>

        {outcome ? (
          <Animated.View key={`${outcome.kind}:${outcome.url}`} accessibilityLiveRegion="polite" style={{ animationName: appear, animationDuration: t.duration.base, animationTimingFunction: ease.cssOut }}>
            <ProbeResult outcome={outcome} replaces={replaces} onExploreDemo={session.mode === "none" ? exploreDemo : undefined} />
          </Animated.View>
        ) : null}

        {usable ? (
          <Button title="Use this server" size="lg" full onPress={adoptServer} testID="connect-use-server" />
        ) : (
          <Button title="Check connection" size="lg" full loading={probe.checking} onPress={check} testID="connect-check" />
        )}

        {session.mode === "none" && outcome?.kind !== "sign-in" ? (
          <Section title="Without a server">
            <RowGroup>
              <Row title="Explore the demo workspace" subtitle="Sample data with a simulated engine. Nothing is deployed." onPress={exploreDemo} testID="connect-demo-row" />
            </RowGroup>
          </Section>
        ) : null}
      </KeyboardAwareScrollView>
    </Screen>
  );
}

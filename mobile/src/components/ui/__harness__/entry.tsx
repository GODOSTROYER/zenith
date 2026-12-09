/** TEMPORARY verification entry for the UI kit — deleted after the check. */
import { Manrope_500Medium } from "@expo-google-fonts/manrope/500Medium";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { InstrumentSerif_400Regular } from "@expo-google-fonts/instrument-serif/400Regular";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { JetBrainsMono_500Medium } from "@expo-google-fonts/jetbrains-mono/500Medium";
import { useFonts } from "expo-font";
import { Boxes, ExternalLink, Info, Rocket, Search, ShieldCheck } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppRegistry, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import {
  Avatar,
  Button,
  Callout,
  Chip,
  CopyField,
  EmptyState,
  ErrorNote,
  Field,
  FilterChips,
  FooterBar,
  IconButton,
  IconTile,
  Input,
  KeyValue,
  ProgressBar,
  Row,
  RowGroup,
  Screen,
  Section,
  SegmentedControl,
  SheetHeader,
  Skeleton,
  SkeletonRows,
  StatusDot,
  Stepper,
  Surface,
  SwitchRow,
  Text,
  ToastProvider,
  useToast,
} from "@/components/ui";
import { ZenithError } from "@/lib/client/contract";
import { ThemeProvider, useTheme } from "@/theme";

const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const part = params.get("part") ?? "a";

function PartA() {
  const t = useTheme();
  const [env, setEnv] = useState("staging");
  const [filter, setFilter] = useState("all");
  const [on, setOn] = useState(true);
  const [n, setN] = useState(2);
  const toast = useToast();
  useEffect(() => {
    if (params.get("toast")) toast.show({ title: "Rolled back to r11", body: "Production is serving the previous revision.", tone: "ok" });
    if (params.get("switch")) setTimeout(() => setEnv("production"), 300);
  }, [toast]);
  return (
    <Screen
      footer={
        <FooterBar>
          <Button title="Apply plan" icon={Rocket} full haptic="commit" />
        </FooterBar>
      }>
      <Section title="Buttons" action={{ label: "See all", onPress: () => {} }}>
        <View style={{ flexDirection: "row", gap: t.space.sm, flexWrap: "wrap" }}>
          <Button title="Deploy" icon={Rocket} />
          <Button title="Secondary" variant="secondary" />
          <Button title="Ghost" variant="ghost" />
          <Button title="Roll back" variant="danger" size="sm" />
          <Button title="Ask" variant="nav" size="sm" />
          <Button title="Loading" loading />
          <Button title="Large" size="lg" variant="secondary" iconRight={ExternalLink} />
        </View>
        <Button title="Apply to production" disabled disabledReason="Needs one more approval." full />
        <View style={{ flexDirection: "row", gap: t.space.md, alignItems: "center" }}>
          <IconButton icon={Search} label="Search" />
          <IconButton icon={Search} label="Search" filled />
          <IconButton icon={Search} label="Search" filled disabled />
          <Stepper value={n} onChange={setN} label="Replicas" />
          <Avatar name="Ada Lovelace" />
          <Avatar name="grace" tone="nav" size={28} />
          <IconTile icon={Boxes} tone="signal" />
        </View>
      </Section>

      <Section title="Environment" titleAccessory={<Chip label="r12" mono />} footnote="Production always carries the amber tone.">
        <SegmentedControl
          value={env}
          onChange={setEnv}
          options={[
            { value: "dev", label: "Dev" },
            { value: "staging", label: "Staging" },
            { value: "production", label: "Production", tone: "prod" },
          ]}
        />
        <SegmentedControl full={false} value={env} onChange={setEnv} options={[{ value: "staging", label: "Staging" }, { value: "production", label: "Prod" }]} />
        <FilterChips
          bleed
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All", count: 24 },
            { value: "failed", label: "Failed", count: 2 },
            { value: "prod", label: "Production", tone: "prod" },
            { value: "preview", label: "Preview" },
            { value: "long", label: "Something longer" },
          ]}
        />
      </Section>

      <Section title="Rows">
        <RowGroup>
          <Row title="api" subtitle="2 replicas · small" value="$41.20" mono leading={<IconTile icon={Boxes} />} onPress={() => {}} />
          <Row title="A very long service name that has to truncate somewhere" value="us-east-1" leading={<IconTile icon={ShieldCheck} tone="ok" />} onPress={() => {}} />
          {false}
          {0}
          <>
            <Row title="Region" value="eu-central-1 (Frankfurt) with a long suffix that goes on" />
            {[<Row key="x" title="Disabled" subtitle="Cannot change yet" disabled disabledReason="Connect a provider first." onPress={() => {}} />]}
          </>
          <SwitchRow title="Require approval" subtitle="Production deploys wait for a second person." value={on} onValueChange={setOn} />
          <View style={{ padding: t.space.lg }}>
            <Text variant="secondary" tone="mute">
              A custom child gets the default inset rule.
            </Text>
          </View>
          <Row title="Delete project" destructive onPress={() => {}} chevron={false} />
        </RowGroup>
        <Surface proposed>
          <Text variant="bodyStrong">Scale api to 3 replicas</Text>
          <KeyValue label="Revision" value="r12 → r13" mono />
          <KeyValue label="Status" trailing={<Chip label="Proposed" tone="signal" />} />
          <KeyValue label="Connection string" value="postgres://zenith:••••@db.internal:5432/app?sslmode=require" mono />
          <ProgressBar value={0.62} />
        </Surface>
      </Section>
    </Screen>
  );
}

function PartB() {
  const t = useTheme();
  const [q, setQ] = useState("api");
  return (
    <Screen>
      <SheetHeader title="Review plan" subtitle="3 changes · estimate +$12.40/mo" onClose={() => {}} />
      <Section title="Chips">
        <View style={{ flexDirection: "row", gap: t.space.sm, flexWrap: "wrap", alignItems: "center" }}>
          <Chip label="Healthy" tone="ok" />
          <Chip label="Degraded" tone="warn" icon={Info} />
          <Chip label="Failed" tone="err" />
          <Chip label="Deploying" tone="info" leading={<StatusDot tone="info" pulse size={6} />} />
          <Chip label="production" tone="prod" outline />
          <Chip label="neutral" outline />
          <Chip label="r12" mono />
          <StatusDot tone="ok" />
          <StatusDot tone="signal" pulse />
          <Text variant="secondary">chip in a centred row</Text>
        </View>
        <Chip label="hugs in a column" tone="nav" />
      </Section>
      <Section title="Inputs">
        <Field label="Project name" hint="Lowercase letters, numbers and dashes.">
          <Input placeholder="my-project" autoFocus={!!params.get("focus")} />
        </Field>
        <Field label="Server URL" error="That address did not answer. Check the URL and that the server is running.">
          <Input defaultValue="https://zenith.example" mono />
        </Field>
        <Input icon={Search} clearable placeholder="Search projects" value={q} onChangeText={setQ} />
        <Input placeholder="Read only" editable={false} value="locked value" />
        <CopyField label="Endpoint" value="https://api-7f3k2.zenith.dev" trailing={<IconButton icon={ExternalLink} label="Open" tone="mute" size={18} />} />
      </Section>
      <Section title="States">
        <SkeletonRows count={2} leading />
        <Skeleton width="40%" />
        <ErrorNote error={new ZenithError("The server refused the connection.", 503, "Check that the Zenith server is running, then try again.")} onRetry={() => {}} />
        <Callout tone="info" icon={Info} title="Simulated" body="This output comes from the sandbox engine, not a real provider." action={{ label: "Learn more", onPress: () => {} }} />
        <Callout tone="prod" body="Costs are an estimate until the plan applies." />
        <Surface padded={false}>
          <EmptyState icon={Boxes} title="No deployments yet" body="Deploy a revision and its history shows up here." action={{ label: "Open system", onPress: () => {} }} compact />
        </Surface>
      </Section>
    </Screen>
  );
}

function App() {
  const [loaded] = useFonts({ Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold, InstrumentSerif_400Regular, JetBrainsMono_400Regular, JetBrainsMono_500Medium });
  if (!loaded) return null;
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ToastProvider>{part === "a" ? <PartA /> : <PartB />}</ToastProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

AppRegistry.registerComponent("ui-harness", () => App);
if (typeof document !== "undefined") {
  const rootTag = document.getElementById("root");
  if (rootTag) AppRegistry.runApplication("ui-harness", { rootTag });
}

import { View } from "react-native";

import { CopyField, KeyValue, Section, Surface } from "@/components/ui";
import type { Route } from "@/lib/types";

/** A route: the public address, what part of it this route takes, and who looks after TLS and DNS. */
export function RouteInspector({ route }: { route: Route }) {
  return (
    <Section title="Address">
      <CopyField label="Host" value={route.host} />
      <Surface>
        <View>
          <KeyValue label="Path prefix" value={route.pathPrefix} mono />
        <KeyValue label="TLS" value={route.tls ? "On" : "Off, traffic is not encrypted"} valueTone={route.tls ? "ink" : "warn"} />
        <KeyValue label="DNS" value={route.managedDns ? "Managed by Zenith" : "You manage the record"} />
        </View>
      </Surface>
    </Section>
  );
}

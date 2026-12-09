import { View } from "react-native";

import { nodeKindLabel } from "@/components/domain";
import { CopyField, KeyValue, Section, Surface, Text } from "@/components/ui";
import type { Resource } from "@/lib/types";

import { configValue, ownershipExplanation } from "./explain";

/** A resource: its kind, size and configuration, and who operates it. */
export function ResourceInspector({ resource }: { resource: Resource }) {
  const config = Object.entries(resource.config);
  return (
    <>
      <Section title="Configuration">
        <Surface>
          <View>
            <KeyValue label="Kind" value={nodeKindLabel(resource.kind)} />
          <KeyValue label="Size" value={resource.size} mono />
          {config.map(([key, value]) => (
            <KeyValue key={key} label={key} value={configValue(value)} mono />
          ))}
          </View>
        </Surface>
      </Section>

      <Section title="Ownership">
        <Text variant="secondary" tone="mute">
          {ownershipExplanation(resource.ownership)}
        </Text>
        {resource.externalRef ? <CopyField label="External reference" value={resource.externalRef} /> : null}
      </Section>
    </>
  );
}

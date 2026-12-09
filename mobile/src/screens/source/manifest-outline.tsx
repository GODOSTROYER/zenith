import type { ReactNode } from "react";
import { View } from "react-native";

import { NodeIcon } from "@/components/domain";
import { Divider, Row, RowGroup, Section, Surface, Text } from "@/components/ui";
import type { Manifest } from "@/lib/types";
import { useTheme } from "@/theme";

import { capabilityLabel, nodeNames, resourceFigure, resourceLine, routeLine, routeTitle, serviceFigure, serviceLine } from "./manifest-labels";

/**
 * The working manifest as a ledger: four ruled groups, names on the left,
 * figures in mono on the right. Services, resources and routes open their
 * node; a binding is an edge, so it reads as a sentence and opens nothing.
 */
export function ManifestOutline({ manifest, onOpenNode }: { manifest: Manifest; onOpenNode: (nodeId: string) => void }) {
  const t = useTheme();
  const names = nodeNames(manifest);

  return (
    <View style={{ gap: t.space.xl }}>
      <Group title="Services" count={manifest.services.length} none="No services declared.">
        {manifest.services.map((service) => (
          <Row
            key={service.id}
            title={service.name}
            subtitle={serviceLine(service)}
            value={serviceFigure(service)}
            mono
            leading={<NodeIcon kind={service.kind} size={32} />}
            onPress={() => onOpenNode(service.id)}
          />
        ))}
      </Group>

      <Group title="Resources" count={manifest.resources.length} none="No resources declared.">
        {manifest.resources.map((resource) => (
          <Row
            key={resource.id}
            title={resource.name}
            subtitle={resourceLine(resource)}
            value={resourceFigure(resource)}
            mono
            leading={<NodeIcon kind={resource.kind} size={32} />}
            onPress={() => onOpenNode(resource.id)}
          />
        ))}
      </Group>

      <Group title="Routes" count={manifest.routes.length} none="No public routes. Nothing in this system is reachable from the internet.">
        {manifest.routes.map((route) => (
          <Row key={route.id} title={routeTitle(route)} subtitle={routeLine(route)} leading={<NodeIcon kind="route" size={32} />} onPress={() => onOpenNode(route.id)} />
        ))}
      </Group>

      <Section title={`Bindings · ${manifest.bindings.length}`} footnote={manifest.bindings.length > 0 ? "A binding is one node using another. Each one is why a connection exists." : undefined}>
        {manifest.bindings.length === 0 ? (
          <None>No bindings. No node depends on another.</None>
        ) : (
          <Surface padded={false}>
            {manifest.bindings.map((binding, index) => (
              <View key={binding.id}>
                {index > 0 ? <Divider inset={t.space.lg} /> : null}
                <View style={{ paddingHorizontal: t.space.lg, paddingVertical: t.space.md, gap: t.space.xs }}>
                  <Text variant="mono" selectable>
                    {`${names[binding.from] ?? binding.from} → ${names[binding.to] ?? binding.to} `}
                    <Text variant="mono" tone="faint">{`(${capabilityLabel(binding)})`}</Text>
                  </Text>
                  {binding.note ? (
                    <Text variant="secondary" tone="mute">
                      {binding.note}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
          </Surface>
        )}
      </Section>
    </View>
  );
}

function Group({ title, count, none, children }: { title: string; count: number; none: string; children: ReactNode }) {
  return <Section title={`${title} · ${count}`}>{count === 0 ? <None>{none}</None> : <RowGroup>{children}</RowGroup>}</Section>;
}

/** An empty group still appears, so the ledger always has the same four parts. */
function None({ children }: { children: string }) {
  return (
    <Text variant="secondary" tone="faint">
      {children}
    </Text>
  );
}

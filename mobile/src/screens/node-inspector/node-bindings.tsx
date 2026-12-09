import { NodeIcon, type NodeKind } from "@/components/domain";
import { Row, RowGroup, Section, Text } from "@/components/ui";
import { findNode, nodeName } from "@/lib/selection";
import type { Manifest } from "@/lib/types";
import { useTheme } from "@/theme";

import { bindingSentence } from "./explain";

export interface NodeBindingsProps {
  manifest: Manifest;
  nodeId: string;
  /** open the node at the other end of a binding */
  onOpen: (nodeId: string) => void;
}

/** Every binding that touches the node, each as a sentence with its note. Tapping one moves the sheet to the other end. */
export function NodeBindings({ manifest, nodeId, onOpen }: NodeBindingsProps) {
  const t = useTheme();
  const touching = manifest.bindings.filter((binding) => binding.from === nodeId || binding.to === nodeId);

  return (
    <Section title="Bindings" footnote={touching.length > 0 ? "A binding is an explained connection. Zenith injects its configuration into the service that uses it." : undefined}>
      {touching.length === 0 ? (
        <Text variant="secondary" tone="mute">
          Nothing is bound to this node yet.
        </Text>
      ) : (
        <RowGroup>
          {touching.map((binding) => {
            const otherId = binding.from === nodeId ? binding.to : binding.from;
            const other = findNode(manifest, otherId);
            const kind: NodeKind | undefined = other ? (other.nodeType === "route" ? "route" : other.kind) : undefined;
            return (
              <Row
                key={binding.id}
                title={bindingSentence(manifest, binding)}
                titleLines={3}
                subtitle={binding.note}
                subtitleLines={4}
                leading={kind ? <NodeIcon kind={kind} size={t.space.xxl} /> : undefined}
                // The other end may have left the manifest; the sentence still stands, but there is nothing to open.
                onPress={other ? () => onOpen(otherId) : undefined}
                accessibilityHint={other ? `Opens ${nodeName(manifest, otherId)}.` : undefined}
              />
            );
          })}
        </RowGroup>
      )}
    </Section>
  );
}

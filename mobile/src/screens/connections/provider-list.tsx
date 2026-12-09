import { View } from "react-native";

import { ProviderBadge } from "@/components/domain";
import { Divider, Text } from "@/components/ui";
import type { ProviderAvailability, ProviderInfo } from "@/lib/types";
import { useTheme } from "@/theme";

import { providerLimit } from "./connection-status";

const ORDER: Record<ProviderAvailability, number> = { available: 0, preview: 1, planned: 2, coming_later: 3 };

/**
 * Every provider Zenith knows about with its honest label. A ruled reference
 * list on the ground: nothing here is tappable, and nothing but an Available
 * provider is described as deployable.
 */
export function ProviderList({ providers }: { providers: ProviderInfo[] }) {
  const t = useTheme();
  const sorted = [...providers].sort((a, b) => ORDER[a.availability] - ORDER[b.availability]);
  return (
    <View>
      {sorted.map((provider, index) => {
        const limit = providerLimit(provider);
        return (
          <View key={provider.id}>
            {index > 0 ? <Divider /> : null}
            <View style={{ gap: t.space.xs, paddingVertical: t.space.md }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
                <Text variant="bodyStrong" tone={provider.availability === "available" ? "ink" : "mute"} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {provider.displayName}
                </Text>
                <ProviderBadge provider={provider.id} availability={provider.availability} />
              </View>
              <Text variant="secondary" tone="mute">
                {provider.tagline}
              </Text>
              {limit ? <Text variant="secondary">{limit}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

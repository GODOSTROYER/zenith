import { View } from "react-native";

import { Chip, Row, RowGroup, Text } from "@/components/ui";
import type { PublicAlertChannel } from "@/lib/types";
import { useTheme } from "@/theme";

import { channelKindLabel, maskTarget } from "./settings-labels";

/** Where alerts are delivered. Read-only: a channel holds a credential, and those are managed on the web. */
export function AlertChannels({ channels }: { channels: PublicAlertChannel[] }) {
  const t = useTheme();

  if (channels.length === 0) {
    return (
      <Text variant="secondary" tone="faint">
        No delivery channels. Alerts are recorded and shown in the app, and sent nowhere else.
      </Text>
    );
  }

  return (
    <RowGroup>
      {channels.map((channel) => (
        <Row
          key={channel.id}
          title={channel.name}
          subtitle={maskTarget(channel)}
          chevron={false}
          trailing={
            <View style={{ flexDirection: "row", gap: t.space.xs }}>
              {channel.enabled ? null : <Chip label="Off" outline />}
              <Chip label={channelKindLabel(channel.kind)} />
            </View>
          }
        />
      ))}
    </RowGroup>
  );
}

import { Copy, Share as ShareIcon } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { CodeBlock } from "@/components/domain";
import { Button, Text, useToast } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { plural } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useTheme } from "@/theme";

import { canShareFile, shareManifest } from "./share-manifest";

/**
 * The manifest exactly as it is stored: plain values as written, secrets as
 * references by name. Nothing here is edited, so nothing here is masked twice.
 */
export function ManifestJson({ json, slug }: { json: string; slug: string }) {
  const t = useTheme();
  const toast = useToast();
  const [sharing, setSharing] = useState(false);
  const lines = json.split("\n").length;

  const share = async () => {
    haptic.tap();
    setSharing(true);
    try {
      const outcome = await shareManifest(json, slug);
      if (outcome === "copied") toast.show({ title: "Manifest copied", body: `${plural(lines, "line")} of JSON on the clipboard.` });
    } catch (error) {
      const fix = (error as ZenithError).fix;
      toast.show({ title: canShareFile ? "Could not share the manifest" : "Could not copy the manifest", body: fix ?? "Select the text below and copy it instead.", tone: "err" });
    } finally {
      setSharing(false);
    }
  };

  return (
    <View style={{ gap: t.space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
        <View style={{ flex: 1, gap: t.space.hair }}>
          <Text variant="mono" numberOfLines={1} selectable>{`${slug}.manifest.json`}</Text>
          <Text variant="meta" tone="faint" tabular>{`Working copy · ${plural(lines, "line")}`}</Text>
        </View>
        <Button title={canShareFile ? "Share" : "Copy JSON"} icon={canShareFile ? ShareIcon : Copy} variant="secondary" size="sm" loading={sharing} onPress={share} />
      </View>
      <CodeBlock code={json} language="json" copyable />
      <Text variant="meta" tone="faint">
        Secrets appear as references by name. Their values stay on the server and are never part of the manifest.
      </Text>
    </View>
  );
}

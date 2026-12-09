import { Share as ShareIcon } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { CodeBlock } from "@/components/domain";
import { Button, Text, useToast } from "@/components/ui";
import { useTheme } from "@/theme";

import { canShareFile, manifestFileName, shareManifest } from "./share-manifest";

/**
 * The manifest exactly as it is stored: plain values as written, secrets as
 * references by name. Nothing here is edited, so nothing here is masked twice.
 */
export function ManifestJson({ json, slug }: { json: string; slug: string }) {
  const t = useTheme();
  const toast = useToast();
  const [sharing, setSharing] = useState(false);

  const share = () => {
    setSharing(true);
    shareManifest(json, slug)
      .then((outcome) => {
        // The share sheet is its own confirmation; only the fallback needs saying.
        if (outcome === "copied") toast.show({ title: "Manifest copied", body: "Sharing was not available, so the JSON is on the clipboard." });
      })
      .catch(() => {
        toast.show({ title: "Could not share the manifest", body: "Use the copy button on the code block instead.", tone: "err" });
      })
      .finally(() => setSharing(false));
  };

  return (
    <View style={{ gap: t.space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
        <Text variant="secondary" tone="mute" style={{ flex: 1 }}>
          The working copy, exactly as a deploy would snapshot it.
        </Text>
        {/* On the web the code block's own copy button is the whole export. */}
        {canShareFile ? <Button title="Share file" icon={ShareIcon} variant="secondary" size="sm" loading={sharing} onPress={share} /> : null}
      </View>
      <CodeBlock code={json} language="json" copyable title={manifestFileName(slug)} />
      <Text variant="meta" tone="faint">
        Secrets appear as references by name. Their values stay on the server and are never part of the manifest.
      </Text>
    </View>
  );
}

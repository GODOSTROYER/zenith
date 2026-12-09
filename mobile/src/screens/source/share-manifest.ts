import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Share } from "react-native";

/** What the user ended up with, so the caller can say so. */
export type ShareOutcome = "shared" | "copied";

/** True where a native share sheet exists; the web build copies instead. */
export const canShareFile = process.env.EXPO_OS !== "web";

const fileName = (slug: string) => `${slug.replace(/[^a-z0-9-]+/gi, "-") || "project"}.manifest.json`;

/**
 * Hand the manifest to another app.
 *
 * Native: write `<slug>.manifest.json` to the cache and open the share sheet,
 * so it arrives as a real file. If the file route is unavailable, share the
 * text; if that fails too, copy it. Web: copy.
 */
export async function shareManifest(json: string, slug: string): Promise<ShareOutcome> {
  if (!canShareFile) {
    await Clipboard.setStringAsync(json);
    return "copied";
  }

  try {
    if (await Sharing.isAvailableAsync()) {
      const file = new File(Paths.cache, fileName(slug));
      file.create({ overwrite: true });
      await file.write(json);
      await Sharing.shareAsync(file.uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: "Share manifest" });
      return "shared";
    }
  } catch {
    // No writable cache or no file share target: fall through to plain text.
  }

  try {
    await Share.share({ title: fileName(slug), message: json });
    return "shared";
  } catch {
    await Clipboard.setStringAsync(json);
    return "copied";
  }
}

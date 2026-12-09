import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Share } from "react-native";

/** What the user ended up with, so the caller can say so. */
export type ShareOutcome = "shared" | "copied";

/** True where a native share sheet exists; the web build copies instead. */
export const canShareFile = process.env.EXPO_OS !== "web";

export const manifestFileName = (slug: string) => `${slug.replace(/[^a-z0-9-]+/gi, "-") || "project"}.manifest.json`;

/**
 * Hand the manifest to another app.
 *
 * Native: write `<slug>.manifest.json` to the cache and open the share sheet,
 * so it arrives as a real file. If the file route is unavailable, share the
 * text; if that fails too, copy it. Web has no share sheet for files: copy.
 */
export async function shareManifest(json: string, slug: string): Promise<ShareOutcome> {
  if (!canShareFile) {
    await Clipboard.setStringAsync(json);
    return "copied";
  }

  // Preparing the file may fail (no writable cache, no file share target);
  // then the text is shared instead. Once the sheet is up, its outcome is final.
  let uri: string | undefined;
  try {
    if (await Sharing.isAvailableAsync()) {
      const file = new File(Paths.cache, manifestFileName(slug));
      file.create({ overwrite: true });
      await file.write(json);
      uri = file.uri;
    }
  } catch {
    uri = undefined;
  }
  if (uri) {
    await Sharing.shareAsync(uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: "Share manifest" });
    return "shared";
  }

  try {
    await Share.share({ title: manifestFileName(slug), message: json });
    return "shared";
  } catch {
    await Clipboard.setStringAsync(json);
    return "copied";
  }
}

import { Alert } from "react-native";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  /** the label of the way out; defaults to "Cancel" */
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
}

/**
 * A native confirmation before a consequential Navigator action. `Alert.alert`
 * renders nothing on web, so the browser's own dialog stands in there.
 */
export function confirm({ title, message, confirmLabel, cancelLabel = "Cancel", destructive, onConfirm }: ConfirmOptions) {
  if (process.env.EXPO_OS === "web") {
    const ask = (globalThis as { confirm?: (text: string) => boolean }).confirm;
    if (!ask || ask(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: cancelLabel, style: "cancel" },
    { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}

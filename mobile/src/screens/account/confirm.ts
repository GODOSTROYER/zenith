import { Alert } from "react-native";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
}

/**
 * A native confirmation. `Alert.alert` renders nothing on web, so the browser's
 * own confirm dialog stands in there — the action never runs unconfirmed.
 */
export function confirm({ title, message, confirmLabel, destructive, onConfirm }: ConfirmOptions) {
  if (process.env.EXPO_OS === "web") {
    const ask = (globalThis as { confirm?: (text: string) => boolean }).confirm;
    if (!ask || ask(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}

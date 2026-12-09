import { Alert } from "react-native";

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** the confirm button is styled as destructive (cancel a deploy, reject) */
  destructive?: boolean;
}

/**
 * A native yes/no question. Resolves true only when the person chose the
 * confirm button. `Alert` has no web implementation, so the browser's own
 * confirm dialog answers there.
 */
export function confirmAction({ title, message, confirmLabel, cancelLabel = "Cancel", destructive }: ConfirmOptions): Promise<boolean> {
  if (process.env.EXPO_OS === "web") {
    const ask = (globalThis as { confirm?: (text: string) => boolean }).confirm;
    return Promise.resolve(ask ? ask(message ? `${title}\n\n${message}` : title) : false);
  }
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancelLabel, style: "cancel", onPress: () => resolve(false) },
        { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

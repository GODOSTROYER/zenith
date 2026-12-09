import { useSyncExternalStore } from "react";

/**
 * Which node the inspector sheet is showing, shared between the two screens of
 * this package. The map treats it as its selection: the node is outlined and
 * its bindings are emphasised for exactly as long as the sheet is open on it.
 * Presentation state only — nothing here is persisted or sent anywhere.
 */
let current: { projectId: string; nodeId: string } | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function setInspectedNode(projectId: string, nodeId: string) {
  if (current?.projectId === projectId && current.nodeId === nodeId) return;
  current = { projectId, nodeId };
  emit();
}

/** Clears the selection, but only if it is still this node: a sheet that was replaced must not clear its successor. */
export function clearInspectedNode(projectId: string, nodeId: string) {
  if (current?.projectId !== projectId || current.nodeId !== nodeId) return;
  current = null;
  emit();
}

/** The node of this project the inspector is open on, if any. */
export function useInspectedNode(projectId: string): string | null {
  const read = () => (current?.projectId === projectId ? current.nodeId : null);
  return useSyncExternalStore(subscribe, read, read);
}

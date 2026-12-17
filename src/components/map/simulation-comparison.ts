import { replicasOf } from "@/lib/view/guide-sim-model";

interface ScaleTarget { id: string; replicas: number }

/** Same target and limits as the inspector. An old/foreign id must never pick a different service. */
export function scaleOverlay(services: readonly ScaleTarget[], requestedId?: string, replicas?: string) {
  const target = requestedId ? services.find((service) => service.id === requestedId) : services[0];
  if (!target) return undefined;
  return { id: target.id, from: target.replicas, to: replicasOf(replicas, target.replicas) };
}

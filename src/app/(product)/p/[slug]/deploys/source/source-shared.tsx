import { StatusBadge } from "@/components/ui/status-badge";
import type { PushStatus } from "@/lib/stubs/sources";
import { PUSH_STATUS } from "@/lib/view/deploys-source";

export const PUSHES_UNAVAILABLE = "GitHub push delivery history is not connected here. Deploy from Review changes.";

export function PushStatusPill({ status }: { status: PushStatus }) {
  const s = PUSH_STATUS[status];
  return (
    <StatusBadge variant="pill" tone={s.tone}>{s.label}</StatusBadge>
  );
}

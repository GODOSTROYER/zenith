import { Activity, Bell, Cloud, Folder, GitBranch, ShieldAlert, ShieldCheck, type LucideIcon } from "lucide-react";
import type { AuditIconKey } from "@/lib/view/team-access-audit";
import { cx } from "@/lib/format";

const ICONS: Record<AuditIconKey, LucideIcon> = {
  deploy: GitBranch,
  access: ShieldCheck,
  activity: Activity,
  connection: Cloud,
  security: ShieldAlert,
  alert: Bell,
  project: Folder,
};

/** The category glyph beside an activity title (44). Decorative: the title carries the meaning. */
export function AuditIcon({ icon, className }: { icon: AuditIconKey; className?: string }) {
  const Icon = ICONS[icon];
  return <Icon aria-hidden="true" strokeWidth={1.75} className={cx("h-4 w-4 shrink-0 text-ink-mute", className)} />;
}

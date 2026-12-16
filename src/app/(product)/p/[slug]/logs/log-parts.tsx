/** 09 Logs — pieces the table and the entry drawer share. */
import { ServiceMark } from "@/components/marks/service-mark";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";
import type { LogLevel } from "@/lib/view/project-views-logs";

export interface LogService {
  id: string;
  name: string;
  mark: ServiceMarkKind;
  isStatic: boolean;
}

export const LEVEL_INK: Record<LogLevel, string> = {
  info: "text-ink-mute",
  warn: "text-warn",
  error: "text-err",
};

export function ServiceLabel({ service, fallback }: { service: LogService | undefined; fallback: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 font-medium text-ink">
      <ServiceMark kind={service?.mark ?? "unknown"} size={18} />
      <span className="truncate">{service?.name ?? fallback}</span>
    </span>
  );
}


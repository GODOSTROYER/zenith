import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

/** A keyboard-native disclosure. Keep warnings and blocked reasons outside it. */
export function SettingsDisclosure({ title, value, children }: {title:string;value?:ReactNode;children:ReactNode}) {
  return <details className="group/detail min-w-0 border-t border-line">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-ctl px-1 text-[13px] font-medium text-ink outline-offset-2 hover:text-signal-text focus-visible:outline-2 focus-visible:outline-signal [&::-webkit-details-marker]:hidden">
      <span>{title}</span>{value && <span className="ml-auto text-right text-[12px] font-normal text-ink-mute">{value}</span>}
      <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-ink-faint transition-transform motion-reduce:transition-none group-open/detail:rotate-90 ${value ? "" : "ml-auto"}`}/>
    </summary>
    <div className="pb-4 pt-1">{children}</div>
  </details>
}

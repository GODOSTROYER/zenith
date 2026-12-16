"use client";
import { PanelBody, PanelHeader } from "@/components/ui/panel";

export interface PanelPlaceholderProps {
  /** the panel's title as drawn */
  title: string;
  /** design screen numbers: ["21", "22"] */
  screens: string[];
  /** the slice that fills it: "S7 service-flows" */
  slice: string;
  /** the panel's URL params, echoed so deep links can be checked by eye */
  params?: Readonly<Record<string, string>>;
}

/**
 * What a registered panel shows until its slice lands: the kit header (so ✕,
 * Esc and focus already behave as the real panel will) and the same message
 * as `ScreenPlaceholder`. Deliberately plain and obviously temporary.
 */
export function PanelPlaceholder({ title, screens, slice, params = {} }: PanelPlaceholderProps) {
  const entries = Object.entries(params);
  return (
    <>
      <PanelHeader variant="task" title={title} subtitle="This panel is being rebuilt in the new design." />
      <PanelBody className="pt-5">
        <p className="font-mono text-[12px] text-ink-faint">
          Design {screens.join(", ")} · {slice}
        </p>
        {entries.length > 0 && (
          <dl className="mt-4 space-y-1 font-mono text-[12px]">
            {entries.map(([key, value]) => (
              <div key={key} className="flex gap-2">
                <dt className="text-ink-faint">{key}</dt>
                <dd className="min-w-0 truncate text-ink-mute">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </PanelBody>
    </>
  );
}

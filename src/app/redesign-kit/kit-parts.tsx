import type { ReactNode } from "react";

export function Section({ name, screens, children, wide = false }: { name: string; screens: string; children: ReactNode; wide?: boolean }) {
  return (
    <section id={name} aria-labelledby={`${name}-h`} className="border-t border-line py-10" data-kit-section={name}>
      <div className="mb-6 flex items-baseline gap-3">
        <h2 id={`${name}-h`} className="font-mono text-[15px] font-semibold text-ink">
          {name}
        </h2>
        <span className="text-[12.5px] text-ink-mute">screens {screens}</span>
      </div>
      <div className={wide ? "" : "max-w-[1180px]"}>{children}</div>
    </section>
  );
}

export function Demo({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="mb-3 text-[12px] uppercase tracking-[0.06em] text-ink-faint">{label}</p>
      {children}
    </div>
  );
}

/** A canvas-like frame the demo panels float in, as the canvas host will place them. */
export function PanelFrame({ children, height = 732 }: { children: ReactNode; height?: number }) {
  return (
    <div className="relative w-full overflow-hidden rounded-card border border-line bg-canvas lg:w-[500px]" style={{ height }}>
      {children}
    </div>
  );
}

export const PANEL_PLACE = "absolute inset-0 lg:inset-auto lg:right-4 lg:top-4 lg:bottom-4";

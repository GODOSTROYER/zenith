"use client";
/**
 * Renders the panel named by `?panel=` inside the kit `Panel` (PLAN §4.4).
 * Side panels float on the right of the canvas at ≥1024px; "wide" panels (12,
 * 14) cover the canvas area; on phones both are a full-screen sheet over the
 * canvas. Each panel loads lazily, behind its own Suspense and error boundary,
 * so one broken panel never takes the canvas with it.
 */
import { Component, lazy, Suspense, useCallback, type ComponentType, type ErrorInfo, type LazyExoticComponent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { PANELS, type PanelProps } from "@/components/panels/registry";
import { cx } from "@/lib/format";
import { PANEL_NAMES, usePanelRoute, type PanelName } from "./use-panel-route";

const LAZY = Object.fromEntries(PANEL_NAMES.map((name) => [name, lazy(PANELS[name].load)])) as Record<
  PanelName,
  LazyExoticComponent<ComponentType<PanelProps>>
>;

/** Where the host puts each presentation inside the canvas area. */
export const PANEL_PLACEMENT: Record<"side" | "wide", string> = {
  side: "absolute inset-0 z-30 lg:inset-auto lg:top-4 lg:right-4 lg:bottom-4",
  wide: "absolute inset-0 z-30 lg:w-full! lg:rounded-none! lg:border-0! lg:shadow-none! bg-bg0",
};

export interface CanvasPanelHostProps {
  /** called after the panel route is cleared (✕, Esc) — the canvas returns focus to its node */
  onClose?: () => void;
  className?: string;
}

export function CanvasPanelHost({ onClose, className }: CanvasPanelHostProps) {
  const route = usePanelRoute();
  const { panel, params, close: clearRoute } = route;
  const close = useCallback(() => {
    clearRoute();
    onClose?.();
  }, [clearRoute, onClose]);

  if (!panel) return null;
  const entry = PANELS[panel];
  const Body = LAZY[panel];
  return (
    <Panel
      key={panel}
      open
      onClose={close}
      className={cx(PANEL_PLACEMENT[entry.presentation], className)}
    >
      <div data-panel={panel} className="flex min-h-0 flex-1 flex-col">
        <PanelErrorBoundary title={entry.title} onClose={close}>
          <Suspense fallback={<PanelLoading title={entry.title} />}>
            <Body params={params} close={close} />
          </Suspense>
        </PanelErrorBoundary>
      </div>
    </Panel>
  );
}

function PanelLoading({ title }: { title: string }) {
  return (
    <>
      <PanelHeader variant="task" title={title} />
      <PanelBody className="space-y-3 pt-5">
        <span role="status" className="sr-only">Loading {title}…</span>
        <Skeleton height={14} width="60%" />
        <Skeleton height={12} width="85%" />
        <Skeleton height={12} width="70%" />
      </PanelBody>
    </>
  );
}

interface BoundaryProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

class PanelErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[zenith/ui] panel "${this.props.title}" crashed`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <>
        <PanelHeader variant="task" title={this.props.title} />
        <PanelBody className="pt-5">
          <Callout
            tone="err"
            title={<span className="text-[14px] font-medium text-ink">This panel stopped rendering</span>}
            actions={
              <>
                <Button size="sm" variant="quiet" onClick={() => this.setState({ error: null })}>
                  Try again
                </Button>
                <Button size="sm" variant="ghost" onClick={this.props.onClose}>
                  Close panel
                </Button>
              </>
            }
          >
            <p className="text-[13px] text-ink-mute">
              Nothing was changed. The canvas and the rest of the project still work.
            </p>
          </Callout>
        </PanelBody>
      </>
    );
  }
}

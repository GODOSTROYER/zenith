import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import { AppChrome } from "@/components/shell/app-chrome";
import { ErrorBoundary } from "@/components/shell/error-boundary";
import { ShellProvider } from "@/components/shell/shell-context";
import { GuideProvider } from "@/components/guide/guide-provider";
import { requireProductPageAccess } from "@/lib/waitlist/enforcement";

/**
 * The product shell: one top bar (its mode comes from `resolveShell()`), one
 * toast queue, one notification home. Each screen owns its scroll region
 * inside `main`.
 *
 * The bootstrap response carries the real action catalog. Rendering the shell
 * does not import deployment engines and action handlers just to list titles.
 */
export default async function ProductLayout({ children }: { children: ReactNode }) {
  await requireProductPageAccess();
  return (
    <ToastProvider>
      <ShellProvider>
        <GuideProvider>
          <div data-dashboard-viewport="" className="flex h-dvh flex-col bg-bg0">
            {/* First tab stop on every product page: past the chrome, into the screen. */}
            <a
              href="#main"
              className="sr-only rounded-ctl bg-signal px-3 py-2 text-[13px] font-medium text-on-signal focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[70]"
            >
              Skip to content
            </a>
            <AppChrome>
              <main id="main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 bg-bg0 outline-none">
                <ErrorBoundary what="This screen">{children}</ErrorBoundary>
              </main>
            </AppChrome>
          </div>
        </GuideProvider>
      </ShellProvider>
    </ToastProvider>
  );
}

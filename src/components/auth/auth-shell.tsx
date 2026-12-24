"use client";
import { type ReactNode } from "react";
import Link from "next/link";
import { ToastProvider } from "@/components/ui/toast";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Wordmark } from "@/components/shell/wordmark";

/**
 * Shared frame for login / signup / password pages. When Supabase isn't
 * configured, it says so plainly and offers the demo-mode door instead of
 * rendering a form that cannot work.
 */
export function AuthShell({ configured, children }: { configured: boolean; children: ReactNode }) {
  return (
    <ToastProvider>
      <div className="flex min-h-dvh flex-col bg-bg0 text-ink">
        <header className="flex h-16 items-center justify-between border-b border-line px-6 sm:px-8">
          <Link
            href="/"
            aria-label="Zenith home"
            className="flex items-center gap-2.5"
          >
            <Wordmark size={22} />
          </Link>
          <ThemeToggle />
        </header>
        <main className="mx-auto grid w-full max-w-[1120px] flex-1 items-center gap-10 px-6 py-10 sm:px-8 lg:grid-cols-[1fr_460px] lg:gap-20 lg:py-16">
          <div className="max-w-[440px]">
            {/* Product sans at the page-title scale; the serif display face is the landing page's alone. */}
            <h2 className="app-page-title">Your stack,<br />clearly in view.</h2>
            <p className="mt-4 max-w-[38ch] text-[15px] leading-relaxed text-ink-mute">A workspace for your infrastructure, from the first proposed change to the record it leaves behind.</p>
            <ol className="mt-8 hidden border-y border-line lg:block">
              {["Shape your system", "Review the change and its estimated cost", "Approve, execute, and inspect the result"].map((label, index) => <li key={label} className="flex items-baseline gap-4 border-b border-line py-4 text-[14px] text-ink-mute last:border-0"><span className="tnum font-mono text-[13px] font-semibold text-signal-text">{index + 1}</span>{label}</li>)}
            </ol>
          </div>
          <div className="w-full max-w-[460px] justify-self-center lg:justify-self-end">
            {configured ? (
              children
            ) : (
              <div className="rounded-card border border-line bg-bg2 p-6 sm:p-8">
                <h1 className="app-page-title">Sign-in isn&apos;t configured yet</h1>
                <p className="mt-3 text-[14px] leading-[1.6] text-ink-mute">
                  Zenith is running in local demo mode — one local user, no accounts. To turn on
                  accounts, add Supabase keys to{" "}
                  <span className="font-mono text-[13px] text-ink">.env.local</span> (see{" "}
                  <span className="font-mono text-[13px] text-ink">.env.local.example</span>) and restart.
                </p>
                <Link
                  href="/overview"
                  className="mt-6 inline-flex h-10 items-center justify-center rounded-ctl border border-transparent bg-signal px-4 text-[14px] font-semibold text-on-signal transition-colors hover:bg-signal-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  Continue in demo mode
                </Link>
              </div>
            )}
          </div>
        </main>
      </div>
    </ToastProvider>
  );
}

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { authPageUrl } from "@/lib/auth/oauth";

/** The signup route stays useful while new access is by waitlist admission. */
export function SignupWaitlistNotice({ next }: { next?: string | null }) {
  return (
    <section className="rounded-card border border-line bg-bg2 p-6 sm:p-8" aria-labelledby="signup-waitlist-title">
      <h1 id="signup-waitlist-title" className="app-page-title">Zenith is in early access</h1>
      <Link
        href={authPageUrl("/waitlist", next)}
        className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-ctl border border-transparent bg-signal px-5 text-[14px] font-semibold text-on-signal transition-colors hover:bg-signal-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        Join the waitlist <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </Link>
      <p className="mt-5 border-t border-line pt-4 text-[14px] leading-relaxed text-ink-mute">
        Already approved?{" "}
        <Link href={authPageUrl("/login", next)} className="font-semibold text-signal-text underline-offset-4 hover:underline">Sign in</Link>
      </p>
    </section>
  );
}

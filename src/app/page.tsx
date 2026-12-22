/**
 * The Zenith landing page — the front door.
 * Direction: "Your cloud, in full view" — see docs/zenith-landing-direction.md.
 * Product users pass straight through via the Open Zenith CTA; the page
 * pulls its provider table live from the registry so it can never overclaim.
 */
import type { Metadata, Viewport } from "next";
import { ensureEngine } from "@/lib/engine/engine";
import { providerRegistry } from "@/lib/providers/types";
import { waitlistEnabled } from "@/lib/waitlist/config";
import { Landing, type ProviderRow } from "@/app/_landing/landing";

const TITLE = "Zenith — your cloud, in full view";
const DESCRIPTION =
  "Zenith turns the application you’re building into infrastructure you can understand and operate: see the architecture, each proposed change and its estimated cost before anything runs, keep the same view after you deploy, and work through Claude Code, Codex or Gimbal with clear approval boundaries.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  // Absolute-URL base for the generated social card (see opengraph-image.tsx).
  // Docker's optional build argument is an empty string when not supplied.
  // Treat blank and unset alike; an invalid nonblank URL still fails visibly.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3400"),
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Zenith",
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: "/og.png", width: 1200, height: 630, alt: TITLE }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/og.png"],
  },
};
/**
 * Same content for everyone. It was built once (static) until the nonce CSP;
 * see the note on `dynamic` below.
 *
 * What used to make it dynamic was the CTA: it needed the session
 * (`getSessionUser`, which reads cookies) and the workspace count (`db()`).
 * Both moved to `GET /api/me`, which the CTA fetches for itself — see
 * app/_landing/cta.tsx. Nothing left in this file reads a request.
 *
 * The provider honesty table still comes from the registry, now read at build
 * time, which is the honest source either way: the registry is populated by
 * `ensureEngine()` from a literal list of adapters, so it is a constant of the
 * build, not of the request. `ensureEngine()` and not `ensureBoot()` on
 * purpose — boot also claims the data directory with a pid lock and resumes
 * in-flight deployments, neither of which belongs in a build, and the lock
 * would fail the build outright whenever a dev server held it.
 *
 * `force-static` rather than relying on the default `"auto"`: the default
 * would still prerender this page, but silently stops doing so the day someone
 * adds a `cookies()` call, and nothing in the build output would say the front
 * door had become per-request. Declared, it stays static — under `force-static`
 * the dynamic APIs return empty values rather than opting the route out.
 *
 * That is the trade: `"error"` would refuse the build instead of handing back
 * an empty cookie jar. Worth switching to if this page ever grows a reason to
 * read a request at all.
 *
 * It grew one: the nonce Content-Security-Policy (src/lib/security/csp.ts).
 * A prerendered page carries no per-request nonce, so under that policy every
 * framework script on it would be blocked. Now `force-dynamic`, declared for
 * the same reason as above: visible in the build output (ƒ, not ○). The page
 * still reads nothing per request itself; the render is cheap (ensureEngine()
 * is idempotent), and the root layout supplies the nonce.
 */
export const dynamic = "force-dynamic";

/** Gimbal's panel sits above the keyboard on phones instead of behind it. */
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#08090d", interactiveWidget: "resizes-content" };

export default async function LandingPage() {
  // registers the provider adapters the honesty table reads below
  ensureEngine();
  const providers: ProviderRow[] = [...providerRegistry().values()].map((p) => ({
    id: p.id,
    displayName: p.displayName,
    availability: p.availability,
    tagline: p.tagline,
  }));
  // Roadmap presentation only: this is not a registered connection/provider.
  providers.push({ id: "oracle-coming-later", displayName: "Oracle Cloud", availability: "planned", tagline: "Coming later. Oracle connections and operations are not available yet." });

  return <>
    <link rel="preload" href="/fonts/instrument-serif-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
    <link rel="preload" href="/fonts/instrument-serif-italic-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
    <link rel="preload" href="/fonts/manrope-latin-variable.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
    <Landing providers={providers} waitlistIntakeEnabled={waitlistEnabled()} />
  </>;
}

import type { Metadata } from "next";
import { headers } from "next/headers";
import { ThemeSync } from "@/components/ui/theme-sync";
import { CspClientSetup } from "@/components/security/csp-client-setup";
import { DemoModeBanner } from "@/components/auth/demo-mode-banner";
import { THEME_BOOTSTRAP_SCRIPT } from "@/lib/theme";
import { nonceFromPolicy } from "@/lib/security/csp";
import "./fonts.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Zenith", template: "%s · Zenith" },
  description:
    "Your stack, clearly in view. Map your application and review each change with Zenith. LocalStack execution and AWS Terraform export are supported.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Reading request headers makes every page render per request, which the
  // nonce CSP needs (src/middleware.ts): a prerendered page would carry no
  // nonce and its scripts would be blocked. The theme script gets the nonce.
  const nonce = nonceFromPolicy((await headers()).get("content-security-policy"));
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/manrope-latin-variable.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/bb3ef058b751a6ad-s.p.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        {/*
          Apply the saved theme before paint. The landing defaults to porcelain;
          product routes retain their dark default. "system" follows the device.
        */}
        {/* Browsers hide a parsed nonce attribute from the DOM, so the client always sees "": not a real mismatch. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: THEME_BOOTSTRAP_SCRIPT,
          }}
        />
      </head>
      <body>
        <CspClientSetup />
        <ThemeSync />
        {/* D1: says so on every page whenever sign-in is off (ZENITH_DEMO_MODE=1). */}
        <DemoModeBanner />
        <template dangerouslySetInnerHTML={{ __html: `<!--
Landing direction contract / your cloud, in full view
THESIS: One system, seen before, during and after the change, with Gimbal as the guide who lives in the corner.
OWN-WORLD: Porcelain, ink and vermilion; cut-register vector identity, Instrument Serif, Manrope and precise monospaced evidence.
STORY: Build with the agents you already use, understand the system and the plan, explore growth, choose your path, observe after deployment, decide how much to delegate, keep what is yours.
FIRST VIEWPORT: Monumental editorial headline and real CTA on the left; the application assembling into a readable system on the right; the two paths and their availability stated. Mobile stacks both.
FORM: Eight chapters over one shared presentation state; no demonstration may contradict another.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, DESIGN.md, docs/zenith-landing-direction.md and the verification notes
-->` }} />
        {children}
      </body>
    </html>
  );
}

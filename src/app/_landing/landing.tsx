"use client";

import { useRef } from "react";
import { useCta } from "./cta";
import { LandingExperienceProvider } from "./landing-experience";
import { LandingHeader } from "./landing-header";
import { SpaceHero } from "./space-hero";
import { V2Body } from "./v2/v2-body";
import { LandingWaitlist } from "./landing-waitlist";
import { useLandingNavigation } from "./landing-navigation";
import "./landing.css";

export interface ProviderRow {
  id: string;
  displayName: string;
  availability: "available" | "preview" | "planned";
  tagline: string;
}

/**
 * THESIS: Your cloud, in full view. The sky at its zenith, then the system underneath it.
 * OWN-WORLD: Night sky, nebula and horizon glow at both ends; porcelain daylight in between;
 * the brand lettering as the opening statement; Gimbal at home in the corner.
 * STORY: Welcome → one sentence → the system cards → growth → your agents →
 * your control → your cloud → join the waitlist.
 * FIRST VIEWPORT: The wordmark across the sky, the real CTA, the marks Zenith works with.
 * FORM: Few words, big rounded cards, one shared state, motion that reveals rather than decorates.
 */
export function Landing({ waitlistIntakeEnabled = false }: { providers: ProviderRow[]; waitlistIntakeEnabled?: boolean }) {
  const entry = useCta();
  const cta = entry.href === "/waitlist" && !entry.signedIn && !waitlistIntakeEnabled
    ? { ...entry, label: "Check early access", waitlistDialog: false }
    : entry;
  const page = useRef<HTMLDivElement>(null);
  useLandingNavigation(page);
  return (
    <LandingExperienceProvider>
      <div ref={page} className="zenith-landing">
        <a href="#main" className="zenith-skip">Skip to content</a>
        <LandingHeader cta={cta} />
        <main id="main">
          <SpaceHero cta={cta} />
          {/* V2: the opening sky stays; one raised porcelain sheet slides over it and carries the whole new body. */}
          <div className="zenith-sheet" data-sheet>
            <span className="zenith-sheet-edge" data-sheet-edge aria-hidden="true" />
            <V2Body href={cta.href} signedIn={Boolean(cta.signedIn)} entryText={cta.text} waitlistIntakeEnabled={waitlistIntakeEnabled} />
          </div>
        </main>
        {waitlistIntakeEnabled && cta.href === "/waitlist" && <LandingWaitlist signedIn={cta.signedIn} />}
      </div>
    </LandingExperienceProvider>
  );
}

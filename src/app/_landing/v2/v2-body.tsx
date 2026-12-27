"use client";

import { memo, useEffect, useRef } from "react";
import { BODY_HTML } from "./body.generated";
import { startBody } from "./runtime.generated";
import "./body.css";

const CLOSED_MARKUP = { __html: BODY_HTML };
const OPEN_MARKUP = { __html: BODY_HTML.replaceAll("Check early access", "Join waitlist") };

function entryLabel(href: string, signedIn: boolean) {
  switch (href) {
    case "/overview": return "Open Zenith";
    case "/onboarding": return signedIn ? "Continue setup" : "Start with Gimbal";
    case "/signup": return "Create account";
    default: return signedIn ? "Check access" : null;
  }
}

/** The checked-in design export has a plain /waitlist fallback before hydration. */
export const V2Body = memo(function V2Body({ href, signedIn, entryText, waitlistIntakeEnabled = false }: { href: string; signedIn: boolean; entryText?: string; waitlistIntakeEnabled?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (root.current) return startBody(root.current);
  }, [waitlistIntakeEnabled]);
  useEffect(() => {
    const links = root.current?.querySelectorAll<HTMLAnchorElement>("[data-waitlist-trigger]");
    links?.forEach(link => {
      const label = link.querySelector("span") ?? link;
      const defaultLabel = link.dataset.defaultLabel ?? (label.textContent?.trim() || "Check early access");
      link.dataset.defaultLabel = defaultLabel;
      link.setAttribute("href", href);
      label.textContent = href === "/waitlist" && !signedIn ? defaultLabel : entryText ?? entryLabel(href, signedIn) ?? defaultLabel;
    });
  }, [href, signedIn, entryText, waitlistIntakeEnabled]);
  return <div ref={root} className="zj" dangerouslySetInnerHTML={waitlistIntakeEnabled ? OPEN_MARKUP : CLOSED_MARKUP} />;
});

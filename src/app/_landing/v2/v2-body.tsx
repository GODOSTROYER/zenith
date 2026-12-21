"use client";

import { memo, useEffect, useRef } from "react";
import { BODY_HTML } from "./body.generated";
import { startBody } from "./runtime.generated";
import "./body.css";

const MARKUP = { __html: BODY_HTML };

function entryLabel(href: string, signedIn: boolean) {
  switch (href) {
    case "/overview": return "Open Zenith";
    case "/onboarding": return signedIn ? "Continue setup" : "Start with Gimbal";
    case "/signup": return "Create account";
    default: return signedIn ? "Check access" : null;
  }
}

/** The checked-in design export has a plain /waitlist fallback before hydration. */
export const V2Body = memo(function V2Body({ href, signedIn }: { href: string; signedIn: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (root.current) return startBody(root.current);
  }, []);
  useEffect(() => {
    const links = root.current?.querySelectorAll<HTMLAnchorElement>("[data-waitlist-trigger]");
    links?.forEach(link => {
      const label = link.querySelector("span") ?? link;
      const defaultLabel = link.dataset.defaultLabel ?? (label.textContent?.trim() || "Join waitlist");
      link.dataset.defaultLabel = defaultLabel;
      link.setAttribute("href", href);
      label.textContent = entryLabel(href, signedIn) ?? defaultLabel;
    });
  }, [href, signedIn]);
  return <div ref={root} className="zj" dangerouslySetInnerHTML={MARKUP} />;
});

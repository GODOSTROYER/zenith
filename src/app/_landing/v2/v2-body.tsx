"use client";

import { memo, useEffect, useRef } from "react";
import { BODY_HTML } from "./body.generated";
import { startBody } from "./runtime.generated";
import "./body.css";

/** One stable object, so React never sees a new value and never writes the markup a second time. */
const MARKUP = { __html: BODY_HTML };

/**
 * Landing V2 body: every section after the opening sky.
 *
 * The markup, styles and behaviour are exported from the design source
 * (juice-prep/site, `node export_next.mjs`), not written here: `body.generated.ts`
 * is the sections, `body.css` their stylesheet scoped under `.zj`, and
 * `runtime.generated.js` their scripts. Waitlist actions are plain links to
 * /waitlist marked `data-waitlist-trigger`, so the landing's own dialog and
 * navigation handle them.
 *
 * The scripts bind to the exported elements directly, so those elements must
 * outlive every re-render of the landing: the component is memoised and takes
 * no props, and the scripts start once per set of elements (the marker sits on
 * the exported root, so a replaced tree is bound again rather than left inert).
 */
export const V2Body = memo(function V2Body() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const start = () => {
      const stack = host.firstElementChild as HTMLElement | null;
      if (!stack || stack.dataset.started) return;
      stack.dataset.started = "true";
      startBody();
    };
    start();
    const observer = new MutationObserver(start);
    observer.observe(host, { childList: true });
    return () => observer.disconnect();
  }, []);
  return <div ref={root} className="zj" suppressHydrationWarning dangerouslySetInnerHTML={MARKUP} />;
});

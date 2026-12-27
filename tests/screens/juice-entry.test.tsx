import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { useRef } from "react";
import { expect, it, vi } from "vitest";
import { useLandingNavigation } from "@/app/_landing/landing-navigation";
import { V2Body } from "@/app/_landing/v2/v2-body";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/_landing/landing-motion", () => ({ smoothScroller: () => null }));

function Page({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLandingNavigation(root);
  return <div ref={root}>{children}</div>;
}

it("preserves old shared links and shows the demo action consistently", () => {
  const original = window.location.href;
  const host = document.createElement("div");
  const root = createRoot(host);
  const scroll = vi.fn();
  const previous = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {} }));
  try {
    window.history.replaceState({}, "", "/#agents");
    const demo = <V2Body href="/onboarding" signedIn entryText="Start with Gimbal" />;
    expect(renderToStaticMarkup(demo)).toContain('id="navigator"');
    act(() => root.render(<Page>{demo}</Page>));
    expect(window.location.hash).toBe("#navigator");
    expect(scroll).toHaveBeenCalled();
    expect(host.querySelector("[data-waitlist-trigger]")?.textContent?.trim()).toBe("Start with Gimbal");
    for (const [old, next] of [["before", "problem"], ["gimbal", "navigator"], ["scenarios", "plan-first"]]) {
      window.history.replaceState({}, "", "/#" + old);
      window.dispatchEvent(new Event("hashchange"));
      expect(window.location.hash).toBe("#" + next);
    }
  } finally {
    act(() => root.unmount());
    window.history.replaceState({}, "", original);
    HTMLElement.prototype.scrollIntoView = previous;
    vi.unstubAllGlobals();
  }
});

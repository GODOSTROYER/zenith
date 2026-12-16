/**
 * Every mark is either named (when the caller gives a title) or hidden from
 * assistive technology — never an unnamed image a screen reader announces as
 * "image".
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  GimbalMark,
  PROVIDER_MARK_KINDS,
  ProviderMark,
  SERVICE_MARK_KINDS,
  ServiceMark,
  StarterStackIllustration,
  ZenithMark,
} from "@/components/marks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(el: ReactElement): Element {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
  const mark = host.firstElementChild;
  if (!mark) throw new Error("nothing rendered");
  return mark;
}

/** The accessible name as a screen reader would compute it for these elements. */
const nameOf = (el: Element) => el.getAttribute("aria-label") ?? (el.tagName === "IMG" ? el.getAttribute("alt") : null);

function expectNamed(el: Element, name: string) {
  expect(el.getAttribute("aria-hidden")).toBeNull();
  if (el.tagName.toLowerCase() === "svg") expect(el.getAttribute("role")).toBe("img");
  expect(nameOf(el)).toBe(name);
}

function expectHidden(el: Element) {
  expect(el.getAttribute("aria-hidden")).toBe("true");
  if (el.tagName === "IMG") expect(el.getAttribute("alt")).toBe("");
}

describe("ServiceMark", () => {
  it.each(SERVICE_MARK_KINDS)("%s is named with a title and hidden without", (kind) => {
    expectNamed(render(createElement(ServiceMark, { kind, title: `mark ${kind}` })), `mark ${kind}`);
    act(() => root?.unmount());
    expectHidden(render(createElement(ServiceMark, { kind })));
  });

  it("draws brand marks from /marks at the requested size", () => {
    const img = render(createElement(ServiceMark, { kind: "postgres", size: 40 }));
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("src")).toBe("/marks/postgres.svg");
    expect(img.getAttribute("width")).toBe("40");
    expect(img.getAttribute("height")).toBe("40");
  });

  it("inverts single-colour dark marks outside the light theme only", () => {
    const next = render(createElement(ServiceMark, { kind: "nextjs" }));
    expect(next.className).toContain("invert");
    expect(next.className).toContain("[[data-theme=light]_&]:invert-0");
    act(() => root?.unmount());
    expect(render(createElement(ServiceMark, { kind: "python" })).className).not.toContain("invert");
  });
});

describe("ProviderMark", () => {
  it.each(PROVIDER_MARK_KINDS)("%s is named with a title and hidden without", (provider) => {
    expectNamed(render(createElement(ProviderMark, { provider, title: `on ${provider}` })), `on ${provider}`);
    act(() => root?.unmount());
    expectHidden(render(createElement(ProviderMark, { provider })));
  });

  it("reuses the existing cloud logos and never filters LocalStack", () => {
    expect(render(createElement(ProviderMark, { provider: "gcp" })).getAttribute("src")).toBe("/cloud-logos/google-cloud.svg");
    act(() => root?.unmount());
    const ls = render(createElement(ProviderMark, { provider: "localstack" }));
    expect(ls.getAttribute("src")).toBe("/cloud-logos/localstack.svg");
    expect(ls.className).not.toContain("invert");
  });
});

describe("Zenith, Gimbal and the starter illustration", () => {
  it("draw on currentColor with the signal token", () => {
    for (const el of [createElement(ZenithMark, {}), createElement(GimbalMark, {})]) {
      const svg = render(el);
      expect(svg.getAttribute("class")).toContain("text-signal");
      expect(svg.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b/i);
      expectHidden(svg);
      act(() => root?.unmount());
    }
    expectNamed(render(createElement(GimbalMark, { title: "Gimbal" })), "Gimbal");
  });

  it("uses the 16px optical Zenith symbol below 24px", () => {
    expect(render(createElement(ZenithMark, { size: 16 })).getAttribute("viewBox")).toBe("0 0 16 16");
    act(() => root?.unmount());
    expect(render(createElement(ZenithMark, { size: 32 })).getAttribute("viewBox")).toBe("0 0 32 32");
  });

  it("the starter illustration is decorative and carries the four satellite marks", () => {
    const el = render(createElement(StarterStackIllustration, { size: "sm" }));
    expect(el.getAttribute("aria-hidden")).toBe("true");
    const srcs = [...el.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual(["/marks/github.svg", "/marks/docker.svg", "/marks/supabase.svg", "/marks/postgres.svg"]);
  });
});

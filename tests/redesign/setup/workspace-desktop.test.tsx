import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceEntryArt } from "@/app/(product)/overview/workspace-entry-art";
import { placeCoach } from "@/components/ui/coach-mark";

describe("first-project visual hierarchy", () => {
  it("keeps the desktop diagram illustrative, without another Deploy action or announcement", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<WorkspaceEntryArt repository />);
    const art = host.firstElementChild!;
    expect(art.getAttribute("aria-hidden")).toBe("true");
    for (const label of ["Repository", "Plan", "Deploy"]) expect(art.textContent).toContain(label);
    expect(art.querySelector("a,button,[tabindex],[role=status]")).toBeNull();
    host.innerHTML = renderToStaticMarkup(<WorkspaceEntryArt />);
    expect(host.textContent).not.toContain("Deploy");
  });

  const action = { top: 415, left: 213, width: 196, height: 46 };
  const group = { top: 175, left: 213, width: 455, height: 344 };
  const tip = { width: 352, height: 202 };

  it("clears all hero copy and secondary links while pointing to the real action", () => {
    const mark = placeCoach(action, tip, { width: 1440, height: 900 }, "bottom", group);
    expect(mark.side).toBe("bottom");
    expect(mark.top).toBeGreaterThan(group.top + group.height);
    expect(mark.left + mark.arrow).toBe(action.left + action.width / 2);
  });

  it("uses the other side on a short desktop instead of obscuring the instructions", () => {
    const mark = placeCoach(action, tip, { width: 1250, height: 660 }, "bottom", group);
    expect(mark.side).toBe("right");
    expect(mark.left).toBeGreaterThan(group.left + group.width);
    expect(mark.top + mark.arrow).toBe(action.top + action.height / 2);
  });

  it("prioritises the control if no edge of the group fits inside the viewport", () => {
    const screen = {width: 420, height: 640};
    const anchor = {left: 40, top: 190, width: 160, height: 44};
    const cluster = {left: 0, top: 0, width: 420, height: 640};
    expect(placeCoach(anchor, tip, screen, "bottom", cluster)).toEqual(placeCoach(anchor, tip, screen, "bottom"));
  });
});

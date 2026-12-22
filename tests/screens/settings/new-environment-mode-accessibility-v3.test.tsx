import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NewEnvironmentMode } from "@/app/(product)/p/[slug]/settings/environments/new-environment-mode";
import type { ManagementMode } from "@/lib/domain/types";
import { click, describedBy, mount, rerender } from "../platform/render";

const changes = vi.fn();
function Demo({ initial, options }: { initial?: ManagementMode; options?: readonly ManagementMode[] }) {
  const [mode, setMode] = useState(initial);
  return <NewEnvironmentMode value={mode} options={options} onChange={value => { changes(value); setMode(value); }} />;
}
const radios = (where: ParentNode): HTMLInputElement[] => Array.from(where.querySelectorAll('input[type="radio"]'));
beforeEach(() => { changes.mockReset(); });
afterEach(() => vi.unstubAllGlobals());

describe("New environment's optional mode is a reversible local preference", () => {
  it("defaults to a real, enabled Decide later choice and materializes only allowed native radios", () => {
    const el = mount(<Demo options={["manual", "zenith_managed", "manual"]}/>);
    const group = el.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBe("How Zenith runs the new environment");
    const controls = radios(group);
    expect(controls.map(r=>r.value)).toEqual(["later","manual","zenith_managed"]);
    expect(controls.map(r=>r.checked)).toEqual([true,false,false]);
    expect(new Set(controls.map(r=>r.name)).size).toBe(1);
    for (const r of controls) {
      expect(r.labels?.length).toBe(1);
      expect(document.getElementById(r.getAttribute("aria-labelledby")!)?.textContent).toBeTruthy();
      expect(describedBy(r)).toBeTruthy();
    }
    click(controls[1]);
    expect(controls[1].checked).toBe(true);expect(changes).toHaveBeenLastCalledWith("manual");
    click(controls[0]);
    expect(controls[0].checked).toBe(true);expect(changes).toHaveBeenLastCalledWith(undefined);
    expect(changes).toHaveBeenCalledTimes(2);
  });
  it("scope changes keep the prior choice visibly unavailable; no silent replacement and no provider request",()=>{
    const fetch=vi.fn(()=>{throw Error("Unexpected provider request");});vi.stubGlobal("fetch",fetch);
    const el=mount(<Demo initial="zenith_managed" options={["manual","zenith_managed"]}/>);
    rerender(el,<Demo initial="zenith_managed" options={["manual"]}/>);
    const group=el.querySelector('[role="radiogroup"]')!,controls=radios(group);
    expect(group.getAttribute("aria-invalid")).toBe("true");
    expect(describedBy(group)).toContain("Choose another mode or decide later.");
    const stale=controls.find(r=>r.value==="zenith_managed")!;
    expect(stale.disabled).toBe(true);expect(stale.checked).toBe(true);
    expect(describedBy(stale)).toBe("Unavailable for this target.");expect(changes).not.toHaveBeenCalled();
    click(controls[0]);expect(group.hasAttribute("aria-invalid")).toBe(false);expect(radios(group)).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("multiple drafts get distinct names/IDs so a keyboard selection cannot clear a sibling",()=>{
    const el=mount(<><Demo options={["manual"]}/><Demo options={["manual"]}/></>);
    const groups=el.querySelectorAll('[role="radiogroup"]');
    const a=radios(groups[0]),b=radios(groups[1]);
    expect(a[0].name).not.toBe(b[0].name);expect(new Set([...a,...b].map(r=>r.id)).size).toBe(4);
    click(b[1]);expect(a[0].checked).toBe(true);expect(b[1].checked).toBe(true);
  });
});

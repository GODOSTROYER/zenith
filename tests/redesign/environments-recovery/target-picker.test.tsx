import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { ManifestGraph } from "@/lib/view/manifest-shape";
import { RecoveryTargetPicker } from "@/components/panels/recovery/target-picker";
import { mergePanelParams } from "@/components/canvas/use-panel-route";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const manifest = {
  services: [{id: "api",name: "API",kind: "web"}],
  resources: [{id: "store",name: "Ledger",kind: "postgres"}],
} as Pick<ManifestGraph,"services"|"resources">;

describe("recovering from a project-level incident", () => {
  it("waits for an explicit target and retains the alert and its provenance", () => {
    const host=document.createElement("div");
    const root=createRoot(host);
    const choose=vi.fn();
    try {
      act(()=>root.render(<RecoveryTargetPicker manifest={manifest} environmentName="Staging" alert="evt" missingTarget={false} example onChoose={choose}/>));
      expect(host.textContent).toContain("example incident");
      expect(choose).not.toHaveBeenCalled();
      const buttons=Array.from(host.querySelectorAll("button"));
      expect(buttons).toHaveLength(2);
      act(()=>buttons.find(b=>b.textContent?.includes("Ledger"))!.click());
      expect(choose).toHaveBeenCalledExactlyOnceWith("store");
      expect(mergePanelParams({alert:"evt",source:"example"},{service:choose.mock.calls[0][0]})).toEqual({alert:"evt",source:"example",service:"store"});
    } finally { act(()=>root.unmount()); }
  });
});

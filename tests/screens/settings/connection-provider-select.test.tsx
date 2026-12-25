import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionsSection } from "@/app/(product)/p/[slug]/settings/connections";
import type { ProviderInfo } from "@/app/(product)/p/[slug]/settings/shared";

vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const provider = (id: ProviderInfo["id"], displayName: string, availability: ProviderInfo["availability"]): ProviderInfo =>
  ({ id, displayName, availability, tagline: `${displayName} tagline`, regions: [{ id: "r-1", label: "Region" }] });
const providers = [
  provider("gcp", "Google Cloud", "planned"),
  provider("azure", "Azure", "available"),
  provider("zenith", "Zenith managed platform", "available"),
  provider("sandbox", "Sandbox", "available"),
  provider("localstack", "LocalStack", "available"),
  provider("aws", "AWS", "preview"),
];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent?.trim() === text);

function openForm(awsOnly: boolean) {
  act(() => root.render(
    <ConnectionsSection awsOnly={awsOnly} connections={[]} providers={providers} providerById={new Map(providers.map((p) => [p.id, p]))} loaded error={undefined} role="admin" projectId="p1" refresh={vi.fn()} />,
  ));
  act(() => button("Connect a cloud")!.click());
  const select = host.querySelector("select")!;
  return { select, options: [...select.options].map((option) => ({ id: option.value, label: option.textContent, disabled: option.disabled })) };
}

describe("project settings provider choices", () => {
  it("disables upcoming clouds under the shared label and starts on a usable provider", () => {
    const { select, options } = openForm(false);
    expect(options.filter((option) => option.disabled)).toEqual([
      { id: "gcp", label: "Google Cloud · Coming soon", disabled: true },
      { id: "azure", label: "Azure · Coming soon", disabled: true },
    ]);
    expect(options.map((option) => option.id)).not.toContain("zenith");
    expect(select.value).toBe("sandbox");
    expect(button("Preview and connect")!.disabled).toBe(false);
    expect(button("Use the managed platform")).toBeDefined();
  });

  it("leaves AWS and the local rehearsals as the only choices in the private beta", () => {
    const { options } = openForm(true);
    expect(options.filter((option) => !option.disabled).map((option) => option.id)).toEqual(["sandbox", "localstack", "aws"]);
    expect(options.find((option) => option.id === "zenith")).toEqual({ id: "zenith", label: "Zenith managed platform · Coming soon", disabled: true });
    expect(button("Use the managed platform")).toBeUndefined();
  });
});

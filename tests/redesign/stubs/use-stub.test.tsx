import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastProvider, useToasts, type ToastApi } from "@/components/ui/toast";
import { useStubAction, useStubRead, type StubActionState, type StubReadState } from "@/components/screens/use-stub";
import { ExampleDataChip, EXAMPLE_DATA_DESCRIPTION } from "@/components/screens/example-data-chip";
import { metrics, type MetricsSnapshot } from "@/lib/stubs/metrics";
import { billing } from "@/lib/stubs/billing";
import { drift } from "@/lib/stubs/drift";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => {});
};

describe("useStubRead", () => {
  it("resolves example data, stays stable across renders and re-runs only when the args change", async () => {
    const seen: StubReadState<MetricsSnapshot>[] = [];
    let setService: (id: string) => void = () => {};
    let rerender: () => void = () => {};
    function Probe() {
      const [service, set] = useState("svc-api");
      const [, tick] = useState(0);
      setService = set;
      rerender = () => tick((n) => n + 1);
      // a fresh options object every render must not refetch
      seen.push(useStubRead(metrics.current, "env-1", service, { name: service === "svc-api" ? "api" : "web" }));
      return null;
    }
    act(() => root.render(<Probe />));
    expect(seen[0]).toMatchObject({ data: undefined, loading: true, provenance: "example", stubId: "metrics.current" });

    await flush();
    const loaded = seen.at(-1)!;
    expect(loaded.loading).toBe(false);
    expect(loaded.data).toMatchObject({ serviceId: "svc-api", cpuPct: 94 });

    act(() => rerender());
    await flush();
    expect(seen.at(-1)).toBe(loaded);

    act(() => setService("svc-web"));
    expect(seen.at(-1)).toMatchObject({ loading: true, data: loaded.data });
    await flush();
    expect(seen.at(-1)).toMatchObject({ loading: false, data: { serviceId: "svc-web", cpuPct: 22 } });
  });
});

describe("useStubAction", () => {
  it("shows one neutral notice, changes nothing and returns the unavailable answer", async () => {
    let toasts!: ToastApi;
    let replace!: StubActionState<Parameters<typeof billing.replaceCard>>;
    let restore!: StubActionState<Parameters<typeof drift.restore>>;
    function Probe() {
      toasts = useToasts();
      replace = useStubAction(billing.replaceCard);
      restore = useStubAction(drift.restore);
      return null;
    }
    act(() =>
      root.render(
        <ToastProvider renderToaster={false}>
          <Probe />
        </ToastProvider>
      )
    );

    let answer: Awaited<ReturnType<typeof replace.run>> | undefined;
    await act(async () => {
      answer = await replace.run("ws-1", { returnTo: "/usage/billing" });
    });
    expect(answer).toEqual({
      ok: false,
      reason: "not_available",
      stubId: "billing.replaceCard",
      message: "Payments aren't enabled yet. Nothing was changed.",
    });
    expect(replace.last).toEqual(answer);
    expect(replace.pending).toBe(false);
    expect(toasts.toasts).toHaveLength(1);
    expect(toasts.toasts[0]).toMatchObject({ title: "Payments aren't enabled yet. Nothing was changed.", kind: "info" });

    // a second stub action replaces the notice instead of stacking
    await act(async () => {
      await restore.run("env-1", "svc-api", ["LOG_LEVEL"]);
    });
    expect(toasts.toasts).toHaveLength(1);
    expect(toasts.toasts[0]!.title).toBe(`${drift.restore.info.label}. Nothing was changed.`);
  });
});

describe("ExampleDataChip", () => {
  it("reads 'Example data' and describes itself with the label it is given", () => {
    act(() => root.render(<ExampleDataChip label="Metrics aren't connected to a source yet" />));
    const trigger = host.querySelector("[data-provenance='example']")!;
    expect(trigger.textContent).toBe("Example data");
    const described = document.getElementById(trigger.getAttribute("aria-describedby")!);
    expect(described?.textContent).toBe("Metrics aren't connected to a source yet");
    expect(trigger.getAttribute("tabindex")).toBe("0");
  });

  it("looks the label up from the ledger when given a stub id", async () => {
    act(() => root.render(<ExampleDataChip stubId="metrics.series" />));
    const trigger = host.querySelector("[data-stub-id='metrics.series']")!;
    const description = () => document.getElementById(trigger.getAttribute("aria-describedby")!)?.textContent;
    expect(description()).toBe(EXAMPLE_DATA_DESCRIPTION);
    for (let i = 0; i < 100 && description() === EXAMPLE_DATA_DESCRIPTION; i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    expect(description()).toBe(metrics.series.info.label);
  });
});

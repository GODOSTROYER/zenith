/**
 * Page-level layout pieces (Wave 0 "flows"): the structure every redesigned
 * screen leans on — one H1, the back link before it, actions in reading order,
 * and the aside landmark after the main column.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PageHeader } from "@/components/screens/page-header";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { TwoColumn } from "@/components/flow/page-layout";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(element: ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim();

describe("PageHeader", () => {
  it("renders back link, one H1, status, meta joined by the separator, and actions", () => {
    const el = render(
      <PageHeader
        back={{ href: "/workspace", label: "Settings" }}
        title="Team & access"
        status={<span data-testid="status">Stopped</span>}
        meta={["Workspace", "4 members", null, "1 pending"]}
        secondaryActions={<button>Audit log</button>}
        actions={<button>Invite teammates</button>}
      />
    );
    const headings = el.querySelectorAll("h1, h2, h3");
    expect(headings).toHaveLength(1);
    expect(headings[0].tagName).toBe("H1");
    expect(text(headings[0])).toBe("Team & access");

    const back = el.querySelector("a");
    expect(back?.getAttribute("href")).toBe("/workspace");
    expect(text(back)).toBe("Settings");
    // The back link comes before the title in reading order.
    expect(back!.compareDocumentPosition(headings[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(el.querySelector("[data-testid=status]")).not.toBeNull();
    expect(el.textContent).toContain("Workspace·4 members·1 pending");
    // Separators are decoration: hidden from assistive tech; empty items dropped.
    const seps = [...el.querySelectorAll("[aria-hidden=true]")].filter((s) => s.textContent === "·");
    expect(seps).toHaveLength(2);

    const buttons = [...el.querySelectorAll("button")].map((b) => b.textContent);
    expect(buttons).toEqual(["Audit log", "Invite teammates"]);
  });

  it("uses the slash separator and omits the top row without back or secondary actions", () => {
    const el = render(<PageHeader title="Deploys" meta={["Production", "2 successful deployments"]} metaSeparator="/" />);
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("Production/2 successful deployments");
  });

  it("shows a sentence meta as is", () => {
    const el = render(<PageHeader title="Release draft" meta="These changes stay in your draft until you deploy." />);
    expect(el.textContent).toContain("These changes stay in your draft until you deploy.");
    expect([...el.querySelectorAll("[aria-hidden=true]")].some((s) => s.textContent === "·")).toBe(false);
  });
});

describe("FocusedFlow", () => {
  it("renders back, illustration, H1, subtitle, body and footer in order", () => {
    const el = render(
      <FocusedFlow
        back={{ href: "/overview", label: "Projects" }}
        topActions={<button>Explain</button>}
        illustration={<span data-testid="art" />}
        title="Add your first service"
        subtitle="Choose what you want to run or connect."
        titleId="flow-title"
        footer={<FlowActions secondary={<button>Cancel</button>} primary={<button>Continue</button>} />}
      >
        <p data-testid="body">Body</p>
      </FocusedFlow>
    );
    const h1 = el.querySelector("h1");
    expect(el.querySelectorAll("h1")).toHaveLength(1);
    expect(h1?.id).toBe("flow-title");
    const order = [
      el.querySelector("a"),
      el.querySelector("[data-testid=art]"),
      h1,
      el.querySelector("[data-testid=body]"),
      [...el.querySelectorAll("button")].find((b) => b.textContent === "Continue"),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(text(el)).toContain("Choose what you want to run or connect.");
  });

  it("puts the secondary action before the primary in every layout", () => {
    for (const layout of ["fill", "spread", "end", "center"] as const) {
      const el = render(<FlowActions layout={layout} secondary={<button>Cancel</button>} primary={<button>Create project</button>} />);
      expect([...el.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Cancel", "Create project"]);
      act(() => root?.unmount());
      host?.remove();
      root = null;
    }
  });

  it("renders without a top row when there is no back link", () => {
    const el = render(<FocusedFlow title="New project" width="narrow" align="start" />);
    expect(el.querySelector("a")).toBeNull();
    expect(text(el.querySelector("h1"))).toBe("New project");
  });
});

describe("TwoColumn", () => {
  it("keeps main before a labelled aside landmark", () => {
    const el = render(
      <TwoColumn
        main={<h2>Pending changes</h2>}
        aside={<h2>Monthly estimate</h2>}
        asideLabel="Monthly estimate"
      />
    );
    const aside = el.querySelector("aside");
    expect(aside?.getAttribute("aria-label")).toBe("Monthly estimate");
    expect(text(aside)).toBe("Monthly estimate");
    const [main, side] = el.querySelectorAll("h2");
    expect(text(main)).toBe("Pending changes");
    expect(main.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main.closest("aside")).toBeNull();
  });
});

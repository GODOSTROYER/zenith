/**
 * 03 New project — the form: disabled until the name is valid, viewers told
 * why, Create runs `project.create` and opens the first-service flow, and a
 * refusal stays on the page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ActionResult } from "@/lib/actions/core";

const push = vi.fn();
const executeAction = vi.fn<(id: string, call: unknown) => Promise<ActionResult>>();
const refresh = vi.fn();
let role: "admin" | "editor" | "viewer" | null = "editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }) }));
vi.mock("@/lib/client/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client/api")>()),
  executeAction: (id: string, call: unknown) => executeAction(id, call),
}));
vi.mock("@/components/shell/shell-context", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/shell/shell-context")>();
  const shell = () => ({
    boot: {
      role,
      workspace: { id: "ws-kepler", name: "Kepler Labs" },
      projects: [{ id: "p1", name: "Atlas", slug: "atlas" }],
    },
    loading: false,
    error: undefined,
    refresh,
    catalog: [{ id: "project.create", title: "Create project", category: "project", risk: "low", requiredRole: "editor" }],
  });
  return { ...real, useShell: shell, useShellOptional: shell };
});

const { NewProjectForm } = await import("@/app/(product)/projects/new/new-project-form");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  role = "editor";
  push.mockReset();
  refresh.mockReset();
  executeAction.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(githubImport = false): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<NewProjectForm githubImport={githubImport} />));
  return host;
}

const input = (el: HTMLElement) => el.querySelector<HTMLInputElement>("input[name=name]")!;
const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, " ") ?? "";

function type(el: HTMLElement, value: string) {
  const field = input(el);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("NewProjectForm", () => {
  it("renders the screen as drawn: one H1, the body line, an autofocused empty field", () => {
    const el = render();
    expect(el.querySelectorAll("h1")).toHaveLength(1);
    expect(el.querySelector("h1")?.textContent).toBe("New project");
    expect(text(el)).toContain("You can add services after you create the project.");
    expect(input(el).placeholder).toBe("Enter a project name");
    expect(document.activeElement).toBe(input(el));
    expect(button(el, "Cancel")).toBeTruthy();
    // no Share on this route: the project does not exist yet
    expect(text(el)).not.toContain("Share");
  });

  it("keeps Create disabled until the name is valid, with a reason", () => {
    const el = render();
    const create = button(el, "Create project");
    expect(create.disabled).toBe(true);
    expect(create.title).toBe("Enter a project name first.");
    // the untouched empty field is not an error
    expect(input(el).getAttribute("aria-invalid")).toBeNull();

    type(el, "Northwind");
    expect(button(el, "Create project").disabled).toBe(false);
    expect(text(el)).toContain("/p/northwind");

    type(el, "");
    expect(button(el, "Create project").disabled).toBe(true);
    expect(text(el)).toContain("Enter a project name.");
    expect(input(el).getAttribute("aria-invalid")).toBe("true");
  });

  it("says when an existing project already has the slug", () => {
    const el = render();
    type(el, "atlas");
    expect(button(el, "Create project").disabled).toBe(true);
    expect(text(el)).toContain("“Atlas” already uses /p/atlas. Choose a different name.");
  });

  it("says when the name is too long", () => {
    const el = render();
    type(el, "n".repeat(61));
    expect(button(el, "Create project").disabled).toBe(true);
    expect(text(el)).toContain("60 characters or fewer");
  });

  it("fills a new, free name on each Suggest click and updates the actual project URL", async () => {
    const el = render();
    const suggest = button(el, "Suggest a name");
    expect(suggest.title).toBe("Suggest an unused project name");
    act(() => suggest.click());
    await settle();
    const first = input(el).value;
    act(() => button(el, "Suggest a name").click());
    await settle();
    const second = input(el).value;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect([first, second].map((n) => n.toLowerCase())).not.toContain("atlas");
    expect(button(el, "Create project").disabled).toBe(false);
    expect(text(el)).toContain("The project will open at");
    expect(text(el)).not.toContain("Name ideas are examples");
    expect(document.activeElement).toBe(input(el));
  });

  it("creates the project and opens its first-service flow", async () => {
    executeAction.mockResolvedValue({
      ok: true,
      summary: "Created",
      data: { projectId: "p2", slug: "northwind", environmentId: "e2" },
    } as ActionResult);
    const el = render();
    type(el, "  Northwind ");
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(executeAction).toHaveBeenCalledTimes(1);
    expect(executeAction).toHaveBeenCalledWith("project.create", { input: { name: "Northwind" } });
    expect(push).toHaveBeenCalledWith("/p/northwind/setup");
    expect(refresh).toHaveBeenCalled();
    // still busy while the page leaves, so a second press cannot create twice
    expect(button(el, "Create project").getAttribute("aria-busy")).toBe("true");
  });

  it("carries explicit GitHub import intent through project creation and uses the actual created slug", async () => {
    role = "admin";
    executeAction.mockResolvedValue({ ok: true, summary: "Created", data: { projectId: "p2", slug: "portfolio-2" } } as ActionResult);
    const el = render(true);
    expect(el.querySelector("h1")?.textContent).toBe("Import from GitHub");
    type(el, "Portfolio");
    act(() => button(el, "Create project and choose repository").click());
    await settle();
    expect(executeAction).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/p/portfolio-2/setup/github");
  });

  it("does not let a workspace editor start a repository grant from the direct link", async () => {
    role = "editor";
    const el = render(true);
    expect(text(el)).toContain("Ask a workspace admin to connect GitHub.");
    expect(button(el, "Create project and choose repository").disabled).toBe(true);
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(executeAction).not.toHaveBeenCalled();
  });

  it("navigates to the slug the server returned, not the preview", async () => {
    executeAction.mockResolvedValue({ ok: true, summary: "Created", data: { projectId: "p3", slug: "northwind-2" } } as ActionResult);
    const el = render();
    type(el, "Northwind");
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(push).toHaveBeenCalledWith("/p/northwind-2/setup");
  });

  it("shows a refusal inline and stays on the page", async () => {
    executeAction.mockResolvedValue({ ok: false, summary: "Could not create the project.", error: "The store is read-only." } as ActionResult);
    const el = render();
    type(el, "Northwind");
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(push).not.toHaveBeenCalled();
    expect(text(el)).toContain("Could not create the project.");
    expect(text(el)).toContain("The store is read-only.");
    expect(button(el, "Create project").disabled).toBe(false);
  });

  it("shows a thrown error inline", async () => {
    executeAction.mockRejectedValue(new Error("Network down"));
    const el = render();
    type(el, "Northwind");
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(push).not.toHaveBeenCalled();
    expect(text(el)).toContain("Network down");
  });

  it("does not submit an invalid name", async () => {
    const el = render();
    type(el, "atlas");
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(executeAction).not.toHaveBeenCalled();
  });

  it("locks the form for a viewer and says why", async () => {
    role = "viewer";
    const el = render();
    expect(input(el).disabled).toBe(true);
    expect(button(el, "Suggest a name").disabled).toBe(true);
    const create = button(el, "Create project");
    expect(create.disabled).toBe(true);
    expect(create.title).toContain("needs the editor role and you are viewer");
    expect(text(el)).toContain("Creating a project needs the editor role and you are viewer");
    act(() => el.querySelector("form")!.requestSubmit());
    await settle();
    expect(executeAction).not.toHaveBeenCalled();
  });

  it("Cancel goes back to the workspace overview", () => {
    const el = render();
    act(() => button(el, "Cancel").click());
    expect(push).toHaveBeenCalledWith("/overview");
  });
});

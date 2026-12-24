/**
 * The account, hosted apps, invitation and sign-in re-skin (legacy worker
 * account-apps-auth): what the new chrome promises — product sans headlines,
 * the focused-flow column, the document header with its back link — and that
 * the hosting disclosures survived being tidied into a summary list.
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { AuthShell } from "@/components/auth/auth-shell";
import { RuntimeBanner } from "@/app/(product)/apps/runtime-banner";
import { createNeedsRole, publishBlockedReason } from "@/app/(product)/apps/gating";
import AcceptInvitePage from "@/app/(product)/apps/accept/page";
import { builder, runtime } from "../../../screens/apps/fixtures";

const state = vi.hoisted(() => ({ shell: { boot: null as unknown, loading: false, refresh: () => {} } }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => state.shell }));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children?: ReactNode; className?: string }) => (
    <a href={href} className={className}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/login",
  useSearchParams: () => new URLSearchParams(),
}));

const dom = (html: string) => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
};

describe("sign-in frame", () => {
  it("sets the headline in the product sans, never the landing page's serif", () => {
    const host = dom(renderToStaticMarkup(<AuthShell configured><form aria-label="Sign in" /></AuthShell>));
    const headline = [...host.querySelectorAll("h2")].find((h) => h.textContent?.includes("clearly in view"));
    expect(headline?.className).toContain("app-page-title");
    expect(host.innerHTML).not.toContain("font-display");
    expect(host.querySelector('form[aria-label="Sign in"]')).not.toBeNull();
  });

  it("keeps the not-configured message and the demo door when Supabase is off", () => {
    const host = dom(renderToStaticMarkup(<AuthShell configured={false}><form aria-label="Sign in" /></AuthShell>));
    expect(host.querySelector("h1")?.textContent).toBe("Sign-in isn't configured yet");
    expect(host.textContent).toContain(".env.local.example");
    expect(host.querySelector('a[href="/overview"]')?.textContent).toBe("Continue in demo mode");
    // The form is not offered when it cannot work.
    expect(host.querySelector("form")).toBeNull();
  });
});

describe("where your apps run", () => {
  const blocked = builder({
    id: "docker",
    label: "Docker container",
    boundary: "Container isolation is the Docker daemon's.",
    availability: { available: false, reason: "No Docker daemon answered.", fix: "Start Docker." },
  });

  it("summarises availability from the same rows it then states in full", () => {
    const host = dom(renderToStaticMarkup(<RuntimeBanner runtime={runtime()} builders={[builder(), blocked]} />));
    const summary = host.querySelector('dl[aria-label="Hosting availability"]');
    expect(summary?.textContent).toContain("Available");
    expect(summary?.textContent).toContain("1 of 2 runners ready");
    // Every statement the API made is still on screen, word for word.
    expect(host.textContent).toContain(runtime().label);
    expect(host.textContent).toContain(builder().boundary);
    expect(host.textContent).toContain("Container isolation is the Docker daemon's.");
    expect(host.textContent).toContain("Unavailable: No Docker daemon answered. Start Docker.");
  });

  it("never claims readiness it was not told about", () => {
    const none = dom(renderToStaticMarkup(<RuntimeBanner runtime={runtime()} builders={[]} />));
    expect(none.textContent).toContain("Not reported");
    expect(none.textContent).toContain("The server did not report any build runner");
    const nothing = dom(renderToStaticMarkup(<RuntimeBanner runtime={runtime()} builders={[blocked]} buildsPaused />));
    expect(nothing.textContent).toContain("0 of 1 runner ready");
    expect(nothing.textContent).toContain("Nothing can be built here right now");
    expect(nothing.textContent).toContain("New builds");
    expect(nothing.textContent).toContain("Builds are paused");
  });

  it("names the renamed settings page where a role is raised", () => {
    expect(createNeedsRole("Kepler Labs")).toContain("Settings → Team & access");
    expect(createNeedsRole("Kepler Labs")).toContain("Creating an app needs the editor role in Kepler Labs");
    const reason = publishBlockedReason({
      appName: "Equipment requests",
      appState: "active",
      workspaceRole: "viewer",
      workspaceName: "Kepler Labs",
      isOwner: true,
      hasRunningJob: false,
    });
    expect(reason).toContain("Settings → Team & access");
    expect(reason).not.toContain("Settings → Members");
  });
});

describe("app invitation as a focused flow", () => {
  it("renders one centred column with the flow's single heading", async () => {
    const html = renderToStaticMarkup(
      <ToastProvider renderToaster={false}>
        {await AcceptInvitePage({ searchParams: Promise.resolve({}) })}
      </ToastProvider>
    );
    const host = dom(html);
    const headings = host.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe("Invitation");
    expect(headings[0].className).toContain("app-page-title");
    expect(host.querySelector(".max-w-\\[520px\\]")).not.toBeNull();
    expect(host.textContent).toContain("This invitation link is incomplete");
  });
});

describe("account in the new document header", () => {
  it("keeps the demo-mode explanation under a page-title heading", async () => {
    const { default: AccountPage } = await import("@/app/(product)/account/page");
    state.shell = { boot: { auth: { configured: false }, user: null }, loading: false, refresh: () => {} };
    const host = dom(renderToStaticMarkup(<AccountPage />));
    const title = host.querySelector("h1");
    expect(title?.textContent).toBe("Account");
    expect(title?.className).toContain("app-page-title");
    expect(host.textContent).toContain("This server has no accounts");
    expect(host.querySelector(".max-w-\\[1072px\\]")).not.toBeNull();
  });

  it("announces loading inside the page column, not a bare skeleton", async () => {
    const { default: AccountPage } = await import("@/app/(product)/account/page");
    state.shell = { boot: null, loading: true, refresh: () => {} };
    const host = dom(renderToStaticMarkup(<AccountPage />));
    expect(host.querySelector('[role="status"][aria-label="Loading your account"]')).not.toBeNull();
  });
});

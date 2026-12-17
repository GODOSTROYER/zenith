/**
 * The Settings index rows (workspace map "Settings tab — index", derived; PLAN D11).
 *
 * Every group and item comes from `SETTINGS_NAV`, the one navigation table.
 * Two rows that table does not carry yet are added here, honestly local:
 * "General" (name, owner, API keys) leads the Workspace group, and "Billing"
 * closes it. Shared request: add both to `SETTINGS_NAV`, then drop LOCAL_*.
 */
import { CreditCard, Settings2 } from "lucide-react";
import { SETTINGS_NAV, type DestinationGroup, type WorkspaceDestination } from "@/components/shell/destinations";

export const LOCAL_GENERAL: WorkspaceDestination = {
  id: "general",
  label: "General",
  href: "/workspace/general",
  icon: Settings2,
  match: "section",
  description: "Name, owner and API keys",
};

export const LOCAL_BILLING: WorkspaceDestination = {
  id: "billing",
  label: "Billing",
  href: "/usage/billing",
  icon: CreditCard,
  match: "section",
  description: "Plan, invoices and payment",
};

/** SETTINGS_NAV with General first and Billing last in the Workspace group, unless the table already has them. */
export function settingsGroups(nav: readonly DestinationGroup[] = SETTINGS_NAV): DestinationGroup[] {
  const hrefs = new Set(nav.flatMap((group) => group.items.map((item) => item.href)));
  return nav.map((group, index) => {
    if (group.id !== "workspace" && !(index === 0 && !nav.some((g) => g.id === "workspace"))) return group;
    const items = [
      ...(hrefs.has(LOCAL_GENERAL.href) ? [] : [LOCAL_GENERAL]),
      ...group.items,
      ...(hrefs.has(LOCAL_BILLING.href) ? [] : [LOCAL_BILLING]),
    ];
    return { ...group, items };
  });
}

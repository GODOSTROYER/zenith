/**
 * `/apps/accept?token=…` — where an invitation link lands.
 *
 * The token is read on the server so the panel never has to wait for a
 * client-side search-param read, and the whole screen is one focused column:
 * whoever arrives here was invited to an app, not to the product.
 */
import type { Metadata } from "next";
import { AppWindow } from "lucide-react";
import { FocusedFlow } from "@/components/flow/focused-flow";
import { IconTile } from "@/components/ui/icon-tile";
import { AcceptPanel } from "./accept-panel";

export const metadata: Metadata = { title: "Accept invitation" };

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params.token;
  const token = typeof raw === "string" && raw.trim() ? raw : null;

  return (
    <div className="h-full overflow-y-auto">
      <FocusedFlow
        title="Invitation"
        subtitle="Accept an invitation to an app someone shared with you."
        illustration={
          <IconTile tone="signal" size={46}>
            <AppWindow aria-hidden="true" strokeWidth={1.75} />
          </IconTile>
        }
      >
        <AcceptPanel token={token} />
      </FocusedFlow>
    </div>
  );
}

"use client";
/**
 * The step after "Send invitation" (31, Share): Zenith never emails an
 * invitation, so every created invite is listed with its link and a Copy
 * button, and any address that failed says why.
 */
import { useId } from "react";
import { AddressField } from "@/components/ui/address-field";
import { Callout } from "@/components/ui/callout";
import { cx } from "@/lib/format";

export interface CreatedInvite {
  email: string;
  url: string;
}

export interface FailedInvite {
  email: string;
  message: string;
}

export interface InviteLinkListProps {
  created: readonly CreatedInvite[];
  failed?: readonly FailedInvite[];
  className?: string;
}

/** "Zenith doesn't email invitations — share this link." (plural when several) */
export function shareSentence(count: number): string {
  return `Zenith doesn't email invitations — share ${count === 1 ? "this link" : "these links"}.`;
}

export function InviteLinkList({ created, failed = [], className }: InviteLinkListProps) {
  const titleId = useId();
  return (
    <div className={cx("min-w-0 space-y-5", className)}>
      {created.length > 0 && (
        <section aria-labelledby={titleId} className="space-y-3">
          <div>
            <h3 id={titleId} className="text-[15px] font-semibold text-ink">
              {created.length === 1 ? "Invitation created" : `${created.length} invitations created`}
            </h3>
            <p className="mt-1 text-[14px] leading-5 text-ink-mute">
              {shareSentence(created.length)} Each link works only for the address it was made for and expires in
              seven days.
            </p>
          </div>
          <ul className="space-y-3">
            {created.map((invite) => (
              <li key={invite.email} className="min-w-0 space-y-1.5">
                <p className="truncate text-[14px] font-medium text-ink" title={invite.email}>
                  {invite.email}
                </p>
                <AddressField value={invite.url} label={`Invitation link for ${invite.email}`} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {failed.length > 0 && (
        <Callout tone="err" title={failed.length === 1 ? "One invitation wasn't created" : `${failed.length} invitations weren't created`}>
          <ul className="space-y-1">
            {failed.map((f) => (
              <li key={f.email}>
                <span className="font-medium text-ink">{f.email}</span> — {f.message}
              </li>
            ))}
          </ul>
        </Callout>
      )}
    </div>
  );
}

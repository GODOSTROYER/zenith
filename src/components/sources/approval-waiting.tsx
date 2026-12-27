"use client";
/** An organization owner was asked to approve the GitHub App. Says what happens next; never implies access exists. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { TimeAgo } from "@/components/ui/time-ago";
import { dismissApproval } from "@/lib/client/setup-github";
import { sourceError } from "./repository-picker";

export function ApprovalWaiting({ workspaceId, requestedAt, onDismissed }: { workspaceId: string; requestedAt: string; onDismissed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const dismiss = async () => {
    setBusy(true); setFailure(undefined);
    try { await dismissApproval(workspaceId); onDismissed(); }
    catch (error) { setFailure(sourceError(error)); }
    finally { setBusy(false); }
  };
  return (
    <Callout tone="info" title="Waiting for your organization to approve GitHub access" actions={<Button size="sm" variant="quiet" busy={busy} onClick={() => void dismiss()}>Stop waiting</Button>}>
      <p>An owner of the GitHub organization has to approve the Zenith app. The request was sent <TimeAgo iso={requestedAt} />. No repository is connected yet.</p>
      <p className="mt-1">Once they approve it, continue here to pick your repositories.</p>
      {failure && <p role="alert" className="mt-1 text-err">{failure}</p>}
    </Callout>
  );
}

import { ShieldCheck } from "lucide-react-native";

import { Button, ErrorNote, FooterBar, useToast } from "@/components/ui";
import { usdDelta } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useApprovals, useDecideApproval } from "@/lib/queries";
import type { Deployment } from "@/lib/types";
import { confirmAction } from "@/screens/deploy/confirm-action";

/** Approve or reject the approval that matches this deployment. Both ask once before they act. */
export function ApprovalBar({ deployment, envName }: { deployment: Deployment; envName: string }) {
  const approvals = useApprovals();
  const decide = useDecideApproval();
  const toast = useToast();

  const approval = approvals.data?.find((entry) => entry.deploymentId === deployment.id);
  const decision = decide.variables?.decision;
  // Decided, and the deployment record has not caught up yet: keep the chosen button busy.
  const settling = decide.isPending || decide.isSuccess;
  const missing = approval
    ? undefined
    : approvals.isPending
      ? "Looking for this deployment in the approval queue."
      : approvals.error
        ? "The approval queue could not be read. Pull down to refresh."
        : "No pending approval matches this deployment. Pull down to refresh.";

  const run = (next: "approve" | "reject") => {
    if (!approval) return;
    void confirmAction(
      next === "approve"
        ? { title: `Approve and apply to ${envName}?`, message: `${deployment.changeSummary.replace(/\.$/, "")}. ${usdDelta(deployment.estCostDeltaUsd)} (estimate).`, confirmLabel: "Approve" }
        : { title: "Reject this deployment?", message: "Nothing will be applied. The plan can be reviewed and requested again.", confirmLabel: "Reject", destructive: true },
    ).then((yes) => {
      if (!yes) return;
      haptic.commit();
      decide.mutate(
        { approvalId: approval.id, decision: next },
        {
          onSuccess: () => toast.show(next === "approve" ? { title: "Approved", body: "Applying the plan now." } : { title: "Rejected", body: "Nothing was applied." }),
          onError: () => haptic.error(),
        },
      );
    });
  };

  return (
    <FooterBar>
      {decide.error ? <ErrorNote error={decide.error} title="The decision was not recorded" /> : null}
      <Button
        title="Approve and apply"
        icon={ShieldCheck}
        size="lg"
        full
        // The press opens a question; the haptic belongs to the answer.
        haptic="none"
        loading={settling && decision === "approve"}
        disabled={settling ? decision !== "approve" : !approval}
        disabledReason={settling ? undefined : missing}
        onPress={() => run("approve")}
      />
      <Button title="Reject" variant="secondary" full haptic="none" loading={settling && decision === "reject"} disabled={settling ? decision !== "reject" : !approval} onPress={() => run("reject")} />
    </FooterBar>
  );
}

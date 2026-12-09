import { Button, ErrorNote, FooterBar } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { useCancelDeployment } from "@/lib/queries";
import { confirmAction } from "@/screens/deploy/confirm-action";

/**
 * "Cancel deployment", pinned where a thumb finds it while something is in
 * flight. Quiet (ghost) and behind one question: stopping is consequential too.
 */
export function CancelBar({ deploymentId, waiting }: { deploymentId: string; /** nothing has started: this withdraws a request for approval */ waiting?: boolean }) {
  const cancel = useCancelDeployment();

  const run = () => {
    void confirmAction({
      title: "Cancel this deployment?",
      message: waiting ? "Nothing has been applied. The request for approval is withdrawn." : "Steps that already finished stay applied. Nothing further will run.",
      confirmLabel: "Cancel deployment",
      cancelLabel: waiting ? "Keep waiting" : "Keep running",
      destructive: true,
    }).then((yes) => {
      if (!yes) return;
      haptic.commit();
      cancel.mutate(deploymentId, { onError: () => haptic.error() });
    });
  };

  return (
    <FooterBar>
      {cancel.error ? <ErrorNote error={cancel.error} title="The deployment could not be cancelled" /> : null}
      {/* Stays busy after the request lands: the record says "cancelled" a moment later. */}
      <Button title="Cancel deployment" variant="ghost" full haptic="none" loading={cancel.isPending || cancel.isSuccess} onPress={run} />
    </FooterBar>
  );
}

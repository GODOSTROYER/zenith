import type { Href } from "expo-router";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";

import { Callout, EmptyState, ErrorNote, Field, Input, SheetHeader, Skeleton, Text, useToast } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { useApprovals, useBootstrap, useDecideApproval, useNavigatorRun } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { Approval } from "@/lib/types";
import { useTheme } from "@/theme";

import { ApprovalContext } from "./approval-context";
import { ApprovalFacts } from "./approval-facts";
import { DecisionBar } from "./decision-bar";
import { approvalKindTitle, decidedToast, decisionGate, neededRole, type Decision } from "./decision-labels";

/** Until the bar has been measured: two buttons and their padding. */
const BAR_ESTIMATE = 96;

/**
 * One approval, decided in one view.
 * Focal element: what is being asked (the title) and the two buttons under it.
 * Everything between is the evidence for the decision, in the order it is weighed.
 */
export function ApprovalSheet({ approvalId }: { approvalId: string }) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const approvals = useApprovals();
  const boot = useBootstrap();
  const decide = useDecideApproval();
  const [note, setNote] = useState("");
  const [barHeight, setBarHeight] = useState(BAR_ESTIMATE);

  // The list drops an approval the moment it is decided. Hold the copy we are
  // deciding, so the sheet does not flip to "already decided" while our own
  // decision lands and the sheet closes.
  const [deciding, setDeciding] = useState<Approval>();
  const approval = approvals.data?.find((candidate) => candidate.id === approvalId) ?? deciding;

  const run = useNavigatorRun(approval?.runId);
  const stepRole = run.data?.steps.find((step) => step.id === approval?.stepId)?.requiredRole;

  const close = () => (router.canGoBack() ? router.back() : router.replace(routes.approvals()));
  /**
   * Leaving for a full screen replaces the sheet: a screen pushed while a
   * sheet is presented lands underneath it.
   */
  const leaveFor = (href: Href) => router.replace(href);

  const onDecide = (decision: Decision) => {
    if (!approval) return;
    setDeciding(approval);
    decide.mutate(
      { approvalId: approval.id, decision, note: note.trim() || undefined },
      {
        onSuccess: () => {
          haptic.commit();
          toast.show(decidedToast(approval, decision));
          // An approved deployment starts at once: go and watch it land.
          if (decision === "approve" && approval.kind === "deployment" && approval.deploymentId) leaveFor(routes.deployment(approval.deploymentId));
          else close();
        },
        onError: () => {
          haptic.error();
          // If it failed because someone else got there first, the list says so on its next read.
          setDeciding(undefined);
        },
      },
    );
  };

  if (!approval) {
    return (
      <View style={{ flex: 1 }}>
        <SheetHeader title="Approval" onClose={close} />
        {approvals.isPending ? (
          <Loading />
        ) : approvals.error && !approvals.data ? (
          <View style={{ paddingHorizontal: t.space.gutter }}>
            <ErrorNote error={approvals.error} onRetry={() => void approvals.refetch()} title="This approval did not load" />
          </View>
        ) : (
          <EmptyState title="This was already decided." body="It is no longer waiting on anyone. Someone approved or rejected it, or the change was cancelled." action={{ label: "Back to approvals", onPress: close }} />
        )}
      </View>
    );
  }

  const environment = boot.data?.environments.find((candidate) => candidate.id === approval.environmentId);
  const projectName = boot.data ? (boot.data.projects.find((project) => project.id === approval.projectId)?.name ?? "Unknown project") : boot.error ? "Unknown project" : undefined;
  const lockedReason = decisionGate(boot.data?.role, neededRole(approval, boot.data?.catalog, stepRole), !boot.data && !!boot.error);
  // Stays "in flight" after success too: the sheet is on its way out, and a second tap must not land.
  const pending = decide.isPending || decide.isSuccess ? decide.variables?.decision : undefined;

  return (
    <View style={{ flex: 1 }}>
      <SheetHeader title={approvalKindTitle(approval)} onClose={close} />
      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        bottomOffset={barHeight + t.space.lg}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={process.env.EXPO_OS === "ios" ? "interactive" : "on-drag"}
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.sm, paddingBottom: t.space.xl, gap: t.space.xl }}>
        <View style={{ gap: t.space.sm }}>
          <Text variant="heading" selectable>
            {approval.title}
          </Text>
          {approval.summary ? (
            <Text variant="body" tone="mute" selectable>
              {approval.summary}
            </Text>
          ) : null}
        </View>

        {environment?.class === "production" ? (
          <Callout
            tone="prod"
            title="This is production"
            body={approval.kind === "deployment" ? "Approving starts changing the environment right away." : "Approving lets the Navigator run this step against production."}
          />
        ) : null}

        <ApprovalFacts approval={approval} projectName={projectName} environment={environment} />

        <ApprovalContext approval={approval} onOpen={leaveFor} />

        {lockedReason ? null : (
          <Field label="Note" hint="Optional. Sent with your decision.">
            <Input
              value={note}
              onChangeText={setNote}
              placeholder="Why, for whoever reads this later"
              multiline
              maxLength={500}
              editable={!pending}
              accessibilityLabel="Note for this decision"
              style={{ minHeight: 88, paddingVertical: t.space.md, textAlignVertical: "top" }}
            />
          </Field>
        )}
      </KeyboardAwareScrollView>

      {/* Rides the keyboard, so the note never hides the two buttons. */}
      <KeyboardStickyView onLayout={(event) => setBarHeight(Math.round(event.nativeEvent.layout.height))}>
        <DecisionBar pending={pending} lockedReason={lockedReason} error={decide.error} onDecide={onDecide} />
      </KeyboardStickyView>
    </View>
  );
}

function Loading() {
  const t = useTheme();
  return (
    <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.lg }}>
      <Skeleton width="80%" height={22} />
      <Skeleton width="95%" />
      <Skeleton width="60%" />
      <View style={{ gap: t.space.md, paddingTop: t.space.md }}>
        <Skeleton height={14} />
        <Skeleton height={14} />
        <Skeleton height={14} />
      </View>
    </View>
  );
}

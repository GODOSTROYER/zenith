import { Stack, useRouter } from "expo-router";
import { CircleCheck, Rocket, RotateCcw, SearchX, ShieldCheck } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";

import { Callout, EmptyState, ErrorNote, Screen } from "@/components/ui";
import { plural, rev, titleCase, usdDelta } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useBootstrap, useDeployPlan, useExecuteDeploy, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { DeployPlan } from "@/lib/types";
import { useTheme } from "@/theme";

import { ConfirmBar } from "./confirm-bar";
import { HeaderCancel } from "./header-cancel";
import { PlanChanges } from "./plan-changes";
import { PlanSkeleton } from "./plan-skeleton";
import { PlanSteps } from "./plan-steps";
import { PlanSummary } from "./plan-summary";
import { useHoldAvailable } from "./use-hold-available";

export interface DeployScreenProps {
  projectId: string;
  environmentId: string | undefined;
  /** plan a rollback to this revision instead of deploying the working manifest */
  rollbackTo?: string;
}

/**
 * Plan review. Focal element: the projected monthly cost. Every change is
 * readable, with its cost and risk, before anything applies; production asks
 * for a deliberate confirmation.
 */
export function DeployScreen({ projectId, environmentId, rollbackTo }: DeployScreenProps) {
  const t = useTheme();
  const router = useRouter();
  const planQuery = useDeployPlan(projectId, environmentId, rollbackTo);
  const projectQuery = useProject(projectId);
  const boot = useBootstrap();
  const execute = useExecuteDeploy();
  const holdAvailable = useHoldAvailable();
  const [message, setMessage] = useState("");
  // The plan the person confirmed. Held while the deployment starts so a
  // background re-plan cannot swap the screen under a decision already made.
  const [committed, setCommitted] = useState<DeployPlan | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const close = () => (router.canGoBack() ? router.back() : router.replace(routes.project(projectId)));
  const refresh = () => {
    setRefreshing(true);
    void Promise.all([planQuery.refetch(), projectQuery.refetch()]).finally(() => setRefreshing(false));
  };

  const environment = projectQuery.data?.environments.find((e) => e.id === environmentId) ?? boot.data?.environments.find((e) => e.id === environmentId);
  const project = projectQuery.data?.project ?? boot.data?.projects.find((p) => p.id === projectId);
  const revisions = projectQuery.data?.revisions ?? [];
  const plan = committed ?? planQuery.data;
  // Whether this is production decides how the action is confirmed, so the
  // plan waits for the environment's name and class rather than guessing.
  const namesPending = !environment && (projectQuery.isPending || boot.isPending);

  const rollback = !!rollbackTo;
  const envName = environment?.name ?? "this environment";
  const rollbackNumber = rollbackTo ? revisions.find((r) => r.id === rollbackTo)?.number : undefined;
  const busy = execute.isPending || execute.isSuccess;

  let body: ReactNode;
  let footer: ReactNode = null;

  if (!environmentId) {
    body = <EmptyState icon={SearchX} title="No environment chosen" body="Open a plan from one of the project's environments." action={{ label: "Done", onPress: close }} />;
  } else if (!plan && planQuery.error) {
    body = <ErrorNote error={planQuery.error} title="The plan could not be worked out" onRetry={() => void planQuery.refetch()} />;
  } else if (!plan || namesPending) {
    body = <PlanSkeleton />;
  } else if (plan.changeset.items.length === 0) {
    body = (
      <EmptyState
        icon={CircleCheck}
        title={rollback ? "Nothing to roll back" : "Nothing to deploy"}
        body={rollback ? `${titleCase(envName)} already runs ${rollbackNumber === undefined ? "that revision" : rev(rollbackNumber)}.` : `${titleCase(envName)} already runs the working manifest.`}
        action={{ label: "Done", onPress: close }}
      />
    );
  } else {
    const { changeset } = plan;
    // An environment whose class is unknown is treated like production.
    const deliberate = environment ? environment.class === "production" : true;
    const title = plan.approvalRequired ? "Request approval" : rollback ? (rollbackNumber === undefined ? "Roll back" : `Roll back to ${rev(rollbackNumber)}`) : `Deploy to ${envName}`;
    const verb = plan.approvalRequired ? "Request approval" : rollback ? "Roll back" : "Deploy";
    const blockedReason = plan.blockedReason ?? (boot.data?.role === "viewer" ? "Viewers can read plans. Ask an editor or an admin to start this." : undefined);
    const note = plan.approvalRequired
      ? `${titleCase(envName)} requires approval. This creates a deployment that waits for an approver.${boot.data?.role === "admin" ? " You can approve it on the next screen." : ""}`
      : deliberate && holdAvailable
        ? "Hold the button until it fills. Lifting early cancels."
        : undefined;

    const start = (held: boolean) => {
      if (execute.isPending) return;
      setCommitted(plan);
      execute.mutate(
        { projectId, environmentId, message: message.trim() || undefined, rollbackTo },
        {
          onSuccess: (deployment) => {
            // A completed hold already gave its haptic on the frame it committed.
            if (!held) haptic.commit();
            router.replace(routes.deployment(deployment.id));
          },
          onError: () => {
            setCommitted(null);
            haptic.error();
          },
        },
      );
    };

    body = (
      <>
        <PlanSummary plan={plan} environment={environment} projectName={project?.name} fromNumber={revisions.find((r) => r.id === plan.fromRevisionId)?.number} rollbackNumber={rollbackNumber} rollback={rollback} />
        {changeset.warnings.length > 0 ? (
          <View style={{ gap: t.space.sm }}>
            {changeset.warnings.map((warning, index) => (
              <Callout key={`${index}:${warning}`} tone="warn" body={warning} />
            ))}
          </View>
        ) : null}
        <PlanChanges items={changeset.items} />
        <PlanSteps steps={plan.steps} simulated={plan.simulated} />
      </>
    );

    footer = (
      // The footer holds a text field, so it rides above the keyboard.
      <KeyboardStickyView>
        <ConfirmBar
          title={title}
          holdTitle={`Hold to ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
          icon={plan.approvalRequired ? ShieldCheck : rollback ? RotateCcw : Rocket}
          deliberate={deliberate}
          holdAvailable={holdAvailable}
          question={{
            title: plan.approvalRequired ? `Request approval for ${envName}?` : rollback ? `Roll back ${envName}${rollbackNumber === undefined ? "" : ` to ${rev(rollbackNumber)}`}?` : `Deploy to ${envName}?`,
            message: `${plural(changeset.items.length, "change")}, ${usdDelta(changeset.totalCostDeltaUsd)} (estimate).${plan.approvalRequired ? " Nothing applies until an approver agrees." : ""}`,
            confirmLabel: verb,
          }}
          note={note}
          blockedReason={blockedReason}
          loading={busy}
          error={execute.error}
          message={rollback ? undefined : { value: message, onChange: setMessage }}
          onConfirm={start}
        />
      </KeyboardStickyView>
    );
  }

  return (
    <>
      <Screen refreshing={refreshing} onRefresh={busy ? undefined : refresh} footer={footer}>
        {body}
      </Screen>
      <Stack.Screen options={{ title: "Review plan", headerLeft: () => <HeaderCancel onPress={close} /> }} />
    </>
  );
}

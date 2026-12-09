import { Stack, useRouter } from "expo-router";
import { SearchX, TriangleAlert } from "lucide-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { isDeployInProgress } from "@/components/domain";
import { Callout, EmptyState, ErrorNote, Screen } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { useBootstrap, useDeployment, useDeploymentStream, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { DeploymentStatus, DeploymentStep } from "@/lib/types";

import { ApprovalBar } from "./approval-bar";
import { ApprovalBlock } from "./approval-block";
import { CancelBar } from "./cancel-bar";
import { LOG_ALL, LOG_LIVE, resolveLogFilter } from "./deployment-copy";
import { DeploymentHeader } from "./deployment-header";
import { DeploymentLogs } from "./deployment-logs";
import { DeploymentOutputs } from "./deployment-outputs";
import { DeploymentSkeleton } from "./deployment-skeleton";
import { LivePanel } from "./live-panel";
import { OutcomeBlock } from "./outcome-block";
import { ProgressBlock } from "./progress-block";
import { RollbackPoint } from "./rollback-point";
import { TimelineRecord } from "./timeline-record";

/**
 * One deployment, from live progress to the durable record.
 * Focal element by state: the phase timeline while it runs, the "Live." panel
 * when it lands, the error and its way out when it fails.
 */
export function DeploymentScreen({ deploymentId }: { deploymentId: string }) {
  const router = useRouter();
  const query = useDeployment(deploymentId);
  const deployment = query.data;
  // Subscribed once the record exists; the stream replays from the start, so nothing is missed.
  const stream = useDeploymentStream(deployment ? deploymentId : undefined);
  const boot = useBootstrap();
  const projectQuery = useProject(deployment?.projectId);
  // Which log is being read: null follows the deployment's state (Live while it moves, All afterwards).
  const [logChoice, setLogChoice] = useState<string | null>(null);

  // The status this screen first saw from the server (not from a stale cache).
  // The celebration is for a deployment that lands while someone is watching,
  // never for opening one that had already finished.
  const [openedAs, setOpenedAs] = useState<DeploymentStatus | null>(null);
  if (deployment && openedAs === null && query.isFetchedAfterMount) setOpenedAs(deployment.status);
  const arrived = openedAs !== null && openedAs !== "succeeded" && deployment?.status === "succeeded";
  const celebrated = useRef(false);
  useEffect(() => {
    if (!arrived || celebrated.current) return;
    celebrated.current = true;
    haptic.success();
  }, [arrived]);

  const leave = () => (router.canGoBack() ? router.back() : router.replace(routes.projects()));
  // Returns the promise: the kit's pull-to-refresh spins for the fetch the pull started, never for a poll.
  const refresh = () => Promise.all([query.refetch(), deployment ? projectQuery.refetch() : undefined]);

  let body: ReactNode;
  let footer: ReactNode = null;

  if (!deployment) {
    if (!query.error) body = <DeploymentSkeleton />;
    else if ((query.error as { status?: number }).status === 404)
      body = <EmptyState icon={SearchX} title="Deployment not found" body="It may belong to another workspace, or the link is out of date." action={{ label: "Go back", onPress: leave }} />;
    else body = <ErrorNote error={query.error} title="The deployment could not be loaded" onRetry={() => void query.refetch()} />;
  } else {
    const { status } = deployment;
    const environment = projectQuery.data?.environments.find((e) => e.id === deployment.environmentId) ?? boot.data?.environments.find((e) => e.id === deployment.environmentId);
    const projectName = (projectQuery.data?.project ?? boot.data?.projects.find((p) => p.id === deployment.projectId))?.name;
    const revisions = projectQuery.data?.revisions ?? [];
    const previousId = deployment.previousRevisionId;
    const previousNumber = revisions.find((r) => r.id === previousId)?.number;
    const envName = environment?.name ?? "this environment";
    // The provider behind the environment decides; an output flagged simulated is evidence on its own.
    const connection = boot.data?.connections.find((c) => c.id === environment?.connectionId);
    const simulated = connection?.provider === "sandbox" || deployment.outputs.some((output) => output.simulated);
    const moving = isDeployInProgress(status);

    const rollBack = previousId ? () => router.push(routes.deploy(deployment.projectId, deployment.environmentId, previousId)) : undefined;
    const review = () => router.push(routes.deploy(deployment.projectId, deployment.environmentId));

    const logFilter = resolveLogFilter(logChoice, deployment.steps, moving);
    const selectedStepId = logFilter === LOG_LIVE || logFilter === LOG_ALL ? undefined : logFilter;
    // Tapping a step reads its log; tapping it again lets go.
    const pickStep = (step: DeploymentStep) => setLogChoice(step.id === selectedStepId ? null : step.id);

    const header = <DeploymentHeader deployment={deployment} projectName={projectName} environment={environment} revisionNumber={revisions.find((r) => r.id === deployment.revisionId)?.number} simulated={simulated} />;
    const stale = query.error ? <Callout tone="warn" body="The last refresh failed. This is the last record received. Pull down to try again." /> : null;
    const logs = <DeploymentLogs logs={stream.logs} steps={deployment.steps} moving={moving} streaming={stream.live} filter={logFilter} onFilter={setLogChoice} />;
    const timeline = <TimelineRecord deployment={deployment} selectedStepId={selectedStepId} onStepPress={pickStep} />;

    if (moving) {
      body = (
        <>
          {header}
          {stale}
          {deployment.error ? <Callout tone="warn" icon={TriangleAlert} title="Needs attention" body={deployment.error} /> : null}
          <ProgressBlock deployment={deployment} simulated={simulated} streaming={stream.live} selectedStepId={selectedStepId} onStepPress={pickStep} />
          {logs}
        </>
      );
      footer = <CancelBar deploymentId={deployment.id} />;
    } else if (status === "awaiting_approval") {
      // Unknown until the workspace payload lands: no approve or cancel control is offered on a guess.
      const canApprove = boot.data ? boot.data.role === "admin" : undefined;
      body = (
        <>
          {header}
          {stale}
          <ApprovalBlock deployment={deployment} envName={envName} canApprove={canApprove} />
          {timeline}
          {stream.logs.length > 0 ? logs : null}
        </>
      );
      footer = canApprove === undefined ? null : canApprove ? <ApprovalBar deployment={deployment} envName={envName} /> : <CancelBar deploymentId={deployment.id} waiting />;
    } else if (status === "succeeded") {
      body = (
        <>
          {header}
          {stale}
          <LivePanel deployment={deployment} envName={envName} sandbox={simulated} arrived={arrived} />
          <DeploymentOutputs outputs={deployment.outputs} />
          <RollbackPoint envName={envName} previousNumber={previousNumber} onRollBack={rollBack} />
          {timeline}
          {logs}
        </>
      );
    } else {
      body = (
        <>
          {header}
          {stale}
          <OutcomeBlock deployment={deployment} envName={envName} previousNumber={previousNumber} onRollBack={rollBack} onReview={review} />
          {timeline}
          {logs}
        </>
      );
    }
  }

  return (
    <>
      <Screen onRefresh={refresh} footer={footer}>
        {body}
      </Screen>
      <Stack.Screen options={{ title: "Deployment" }} />
    </>
  );
}

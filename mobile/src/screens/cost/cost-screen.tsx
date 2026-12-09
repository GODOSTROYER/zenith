import { Stack, useRouter } from "expo-router";
import { Layers, ReceiptText } from "lucide-react-native";
import { useState } from "react";

import { Callout, EmptyState, ErrorNote, FilterChips, Screen } from "@/components/ui";
import { useCost, useDeployPlan, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { pickEnvironment, sortEnvironments } from "@/lib/selection";

import { CostBreakdown } from "./cost-breakdown";
import { CostBudget } from "./cost-budget";
import { CostHero } from "./cost-hero";
import { CostHistory } from "./cost-history";
import { CostPending } from "./cost-pending";
import { CostSkeleton } from "./cost-skeleton";

/**
 * Cost — what an environment is estimated to cost each month, how that sits
 * against its budget, what a pending deploy would do to it, and where it goes.
 *
 * Focal element: the monthly estimate. Every figure on this screen is an
 * estimate from the Zenith price table applied to a manifest, never a bill.
 */
export function CostScreen({ projectId, environmentId }: { projectId: string; environmentId?: string }) {
  const router = useRouter();
  const project = useProject(projectId);
  const environments = sortEnvironments(project.data?.environments ?? []);
  const env = pickEnvironment(environments, environmentId);
  const cost = useCost(env?.id);
  const pendingCount = env ? (project.data?.pendingChanges[env.id] ?? 0) : 0;
  // The plan is fetched only to price changes that exist; with nothing pending there is no plan to ask for.
  const plan = useDeployPlan(projectId, pendingCount > 0 ? env?.id : undefined);

  // The spinner belongs to the pull, not to background refetches.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void Promise.allSettled([project.refetch(), env ? cost.refetch() : undefined, env && pendingCount > 0 ? plan.refetch() : undefined]).finally(() => setRefreshing(false));
  };

  const body = () => {
    if (project.isPending) return <CostSkeleton />;
    if (!project.data) return <ErrorNote error={project.error} title="This project did not load" onRetry={() => void project.refetch()} />;
    if (!env) {
      return <EmptyState icon={Layers} title="No environments yet" body="An estimate prices an environment’s manifest, and this project has no environment to price. Environments are added in project settings on the Zenith web app." />;
    }

    const switcher =
      environments.length > 1 ? (
        <FilterChips options={environments.map((e) => ({ value: e.id, label: e.name }))} value={env.id} onChange={(next) => router.setParams({ environmentId: next })} />
      ) : null;

    if (cost.isPending) {
      return (
        <>
          {switcher}
          <CostSkeleton />
        </>
      );
    }
    const estimate = cost.data;
    if (!estimate) {
      return (
        <>
          {switcher}
          <ErrorNote error={cost.error} title={`The estimate for ${env.name} did not load`} onRetry={() => void cost.refetch()} />
        </>
      );
    }

    const budgetUsd = estimate.budgetUsdMonthly ?? env.policies.budgetUsdMonthly;
    const pending =
      pendingCount > 0 ? (
        <CostPending count={pendingCount} changeset={plan.data?.changeset} loading={plan.isPending} failed={!!plan.error} budgetUsd={budgetUsd} onReview={() => router.push(routes.deploy(projectId, env.id))} />
      ) : null;
    const stale = cost.isRefetchError ? <Callout tone="warn" title="This estimate may be out of date" body="The last refresh failed, so this is the estimate from the previous load. Pull down to try again." /> : null;

    if (estimate.lines.length === 0) {
      return (
        <>
          {switcher}
          {stale}
          <EmptyState
            icon={ReceiptText}
            title={env.deployedRevisionId ? `Nothing to price in ${env.name}` : `Nothing is deployed to ${env.name}`}
            body={
              env.deployedRevisionId
                ? "The deployed manifest has no services, managed resources or routes that Zenith prices, so there is no estimate to show."
                : "There is no deployed manifest to price yet. Once a revision is live here, its monthly estimate appears on this screen."
            }
            action={pending ? undefined : { label: "Open the system", onPress: () => router.push(routes.system(projectId, env.id)) }}
          />
          {pending}
        </>
      );
    }

    return (
      <>
        {switcher}
        {stale}
        <CostHero environment={env} revisionNumber={project.data.revisions.find((r) => r.id === env.deployedRevisionId)?.number} monthlyUsd={estimate.monthlyUsd} />
        {env.deployedRevisionId ? null : <Callout tone="info" body={`Nothing is deployed to ${env.name} yet. This prices a manifest that is not running.`} />}
        <CostBudget monthlyUsd={estimate.monthlyUsd} budgetUsd={budgetUsd} />
        {pending}
        <CostBreakdown lines={estimate.lines} totalUsd={estimate.monthlyUsd} onOpenNode={(nodeId) => router.push(routes.node(projectId, nodeId, env.id))} />
        <CostHistory history={estimate.history} />
      </>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: "Cost" }} />
      <Screen refreshing={refreshing} onRefresh={refresh}>
        {body()}
      </Screen>
    </>
  );
}

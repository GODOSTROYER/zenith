"use client";
/**
 * 08 Deploys — compare revisions, check what changed and open the matching
 * logs. Header links (Source activity, Audit log, the stopped deployment,
 * Restore revision), the environment's deployment history as revision cards,
 * and the selected deployment. How Zenith runs the environment (D3 management
 * mode) has no place in the design; it sits under the "Hosting mode" row.
 *
 * This file owns the paging and the selection (`?deployment=<id>` deep links
 * and following the selected environment); the cards are deployment-list.tsx
 * and everything about one deployment is deployment-detail.tsx. The mode
 * panel's install-level facts arrive from the server page (page.tsx).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, GitBranch, History, RotateCcw } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/client/api";
import type { Deployment } from "@/lib/domain/types";
import { MANAGEMENT_MODES } from "@/lib/domain/management-modes";
import { liveDeploymentOf, stoppedPointer } from "@/lib/view/deploys-history";
import { Button } from "@/components/ui/button";
import { EmptyHero } from "@/components/ui/empty-hero";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/ui/status-dot";
import { PageLayout } from "@/components/flow/page-layout";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { useProjectData } from "@/components/shell/project-context";
import { requiredRoleOf, useShellOptional } from "@/components/shell/shell-context";
import { ManagementModePanel, type ModeServerStatus } from "@/components/deploy/management-mode-panel";
import { gate, NEEDS } from "../settings/access";
import { useSelectedEnv, type SelectedEnv } from "@/components/screens/project-data";
import {checkedHistoryPage, checkedRequestedAttempt, historyUnavailable,sameAttemptIdentity, type HistoryScope, type RunReadEnvelope} from "@/lib/view/history-attempt-scope";
import {isOverviewEnvironment,reviewRecordId} from "@/lib/view/overview-record-scope";
import type { ShellData } from "@/components/shell/shell-context";
import { ErrorNote } from "@/components/screens/shared";
import { DeploymentDetail } from "./deployment-detail";
import { DeploymentList } from "./deployment-list";
import { LinkButton } from "./link-button";
import { PAGE_SIZE, type DeploymentPage } from "./status";
import { readHistoryWindow } from "./history-window";

export function DeploysWorkspace({ modeStatus }: { modeStatus?: ModeServerStatus }) {
  const shell=useShellOptional(), selected=useSelectedEnv(), {deployments,selectedEnvId}=useProjectData(), search=useSearchParams();
  const boot=shell?.boot, ws=boot?.workspace?.id, actor=boot?.user?.id??(boot?.auth?.configured===false?"local":undefined);
  const {projectId,data,env}=selected, requested=search.get("deployment"), explicitEnv=search.get("env");
  if(!shell||shell.error||!reviewRecordId(ws)||!reviewRecordId(actor)||!["admin","editor","viewer"].includes(boot?.role??"")||
    search.getAll("env").length>1||search.getAll("deployment").length>1||
    data?.project?.workspaceId!==ws||data.project.id!==projectId||!isOverviewEnvironment(env,projectId)||selectedEnvId!==env.id||
    data.environments.filter(e=>e.id===env.id&&e.projectId===projectId).length!==1|| (explicitEnv!==null&&explicitEnv!==env.id))
    return <PageLayout width="view"><p role="status" className="text-sm text-ink-mute">Deployment history unavailable for the selected environment.</p></PageLayout>;
  if(requested!==null&&!reviewRecordId(requested))return <PageLayout width="view"><p role="status">This deployment link is unavailable.</p></PageLayout>;
  // Unmount the whole stateful boundary, including the stream and any confirmation, before a new selection can paint.
  return <ScopedHistory key={JSON.stringify([ws,actor,boot?.role,boot?.auth?.configured,projectId,env.id,requested,explicitEnv])}
    shell={shell} selectedEnv={selected} workspaceId={ws} requested={requested} explicitEnv={explicitEnv}
    logTarget={search.get("section")==="log"?requested:null} liveDeployments={deployments} modeStatus={modeStatus}/>;
}

function ScopedHistory({modeStatus,shell,selectedEnv,workspaceId,requested,explicitEnv,logTarget,liveDeployments}:{
  modeStatus?:ModeServerStatus;shell:ShellData;selectedEnv:SelectedEnv;workspaceId:string;requested:string|null;
  explicitEnv:string|null;logTarget:string|null;liveDeployments:Deployment[];
}){
  const {data,env,projectId,slug,refresh,setSelectedEnv}=selectedEnv;
  const envId=env?.id;
  const signedNative=shell.boot?.auth?.configured===true && reviewRecordId(shell.boot.user?.id);
  const scope=useMemo<HistoryScope|undefined>(()=>envId?{workspaceId,projectId,environmentId:envId}:undefined,[workspaceId,projectId,envId]);
  const knownEnvironments=JSON.stringify(data.environments.filter(e=>e.projectId===projectId).map(e=>e.id).sort());
  const readPage=useCallback(async(url:string)=>{
    if(!scope)throw historyUnavailable();
    const page=checkedHistoryPage(scope,await api<DeploymentPage>(url,{headers:{"x-zenith-workspace":workspaceId}}));
    if(!signedNative && page.deployments.some(d=>d.executionProtocol==="explicit-v1"))throw historyUnavailable();
    return page;
  },[scope,workspaceId,signedNative]);
  const [loadedList, setList] = useState<Deployment[]>();
  const [loadedBase, setLoadedBase] = useState<string>();
  const [total, setTotal] = useState(0);
  const [succeeded, setSucceeded] = useState<{ base: string; total: number }>();
  const [cursor, setCursor] = useState<string>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<unknown>();
  const [selectedId, setSelectedId] = useState<string>();
  const [linkedDeployment, setLinkedDeployment] = useState<Deployment>();
  const [linkedError, setLinkedError] = useState<unknown>();
  const [reloadTick, setReloadTick] = useState(0);
  const loadedWindow = useRef({ base: "", count: 0, total: 0 });
  const generation = useRef(0),manualChoice=useRef(false);
  const selectEnv = useRef(setSelectedEnv);
  useEffect(() => { selectEnv.current = setSelectedEnv; }, [setSelectedEnv]);

  const base = envId ? `/api/environments/${envId}/deployments?limit=${PAGE_SIZE}` : null;
  // Context changes must not paint an old environment's rows under a new name.
  const list = loadedBase === base ? loadedList : undefined;

  const reload = useCallback(() => setReloadTick((t) => t + 1), []);

  useEffect(() => {
    // The route remains mounted when a notification or command changes only
    // its query. Replace linked state and invalidate the previous request.
    setLinkedDeployment(undefined);
    setLinkedError(undefined);
    setSelectedId(undefined);
    if (!requested||!scope) return;
    let alive = true;
    api<RunReadEnvelope>(`/api/deployments/${encodeURIComponent(requested)}`,{headers:{"x-zenith-workspace":workspaceId}})
      .then((reply) => {
        if (!alive || manualChoice.current) return;
        const deployment=checkedRequestedAttempt(scope,requested,reply,JSON.parse(knownEnvironments),explicitEnv);
        if(deployment.executionProtocol==="explicit-v1" && !signedNative)throw historyUnavailable();
        setLinkedDeployment(deployment);
        setSelectedId(deployment.id);
        if(deployment.environmentId!==scope.environmentId)selectEnv.current(deployment.environmentId);
      })
      .catch(() => { if (alive && !manualChoice.current) setLinkedError(historyUnavailable()); });
    return () => { alive = false; };
  }, [scope, requested, knownEnvironments, explicitEnv,workspaceId,signedNative]);

  // Only a different environment drops the selection and the list; a reload
  // after a deploy settles must not yank the operator off the card they are
  // reading, flash a skeleton, or throw away the streamed log buffer.
  useEffect(() => {
    setSelectedId(undefined);
    setList(undefined);
    setCursor(undefined);
    setLoadingOlder(false);
  }, [base]);

  // A deployment that started elsewhere shows up in the polled payload before
  // this list knows about it. Refetch when that set changes — but not on the
  // first pass, which the fetch below is already covering.
  const liveKey = liveDeployments
    .filter((d) => d.environmentId === envId && d.projectId===projectId)
    .map((d) => `${d.id}:${d.status}`)
    .join(",");
  const seenLive = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (seenLive.current !== undefined && seenLive.current !== liveKey) reload();
    seenLive.current = liveKey;
  }, [liveKey, reload]);

  useEffect(() => {
    if (!base) return;
    let alive = true;
    const request = ++generation.current;
    const previous = loadedWindow.current;
    readHistoryWindow(base, previous.base === base ? previous.count : 0, previous.total, readPage, () => alive && generation.current === request)
      .then((page) => {
        if (!alive || !page) return;
        loadedWindow.current = { base, count: page.deployments.length, total: page.total };
        setLoadedBase(base);
        setList(page.deployments);
        setTotal(page.total);
        setCursor(page.nextCursor);
        setError(undefined);
      })
      .catch(() => { if(alive){setList(undefined);setLinkedDeployment(undefined);setSelectedId(undefined);setSucceeded(undefined);setError(historyUnavailable());} });
    return () => {
      alive = false;
    };
  }, [base, reloadTick,readPage]);

  // "N successful deployments": the endpoint's own count, not the loaded page.
  useEffect(() => {
    if (!envId) return;
    let alive = true;
    const url = `/api/environments/${envId}/deployments?limit=1&status=succeeded`;
    readPage(url)
      .then((page) => { if (alive && page.deployments.every(d=>d.status==="succeeded")) setSucceeded({ base: envId, total: page.total }); })
      .catch(() => { if(alive)setSucceeded(undefined); });
    return () => { alive = false; };
  }, [envId, reloadTick,readPage]);

  const loadOlder = async () => {
    if (!base || !cursor) return;
    const request = generation.current;
    setLoadingOlder(true);
    try {
      const page = await readPage(`${base}&cursor=${encodeURIComponent(cursor)}`);
      if (request !== generation.current) return;
      setList((prev) => {
        const next = [...new Map([...(prev ?? []), ...page.deployments].map((d) => [d.id, d])).values()];
        loadedWindow.current = { base, count: next.length, total: page.total };
        return next;
      });
      setTotal(page.total);
      setCursor(page.nextCursor);
      setError(undefined);
    } catch {
      if (request === generation.current) {setList(undefined);setLinkedDeployment(undefined);setSelectedId(undefined);setError(historyUnavailable());}
    } finally {
      if (request === generation.current) setLoadingOlder(false);
    }
  };

  const chosenList = selectedId?list?.find(d=>d.id===selectedId):undefined;
  const chosenLink = selectedId && linkedDeployment?.id===selectedId && linkedDeployment.environmentId===envId?linkedDeployment:undefined;
  const conflict=!!chosenList && !!chosenLink && !sameAttemptIdentity(chosenList,chosenLink);
  const selected = conflict?undefined:selectedId ? (chosenList??chosenLink) : requested?undefined:list?.[0];

  const revisionNumbers = useMemo(
    () => new Map((data?.revisions ?? []).map((r) => [r.id, r.number])),
    [data]
  );
  const revisionMessages = useMemo(
    () => new Map((data?.revisions ?? []).map((r) => [r.id, r.message])),
    [data]
  );

  if (!data || !env)
    return (
      <PageLayout width="view">
        <div className="space-y-4" aria-busy="true" aria-label="Loading deployments">
          <Skeleton height={36} width="14rem" />
          <Skeleton height={18} width="18rem" />
          <div className="grid gap-8 pt-6 lg:grid-cols-[355px_minmax(0,1fr)]">
            <Skeleton height={220} />
            <Skeleton height={360} />
          </div>
        </div>
      </PageLayout>
    );

  const liveDeployment = liveDeploymentOf(list, env) ?? (linkedDeployment && liveDeploymentOf([linkedDeployment], env));
  const explicitSelection=selected?.executionProtocol==="explicit-v1";
  const showLegacyRestore=!explicitSelection && liveDeployment?.executionProtocol!=="explicit-v1" && !error && !linkedError && !conflict && (!requested || !!selected);
  const hasExplicit=explicitSelection||list?.some(d=>d.executionProtocol==="explicit-v1");
  const stopped = list?.[0]?.executionProtocol==="explicit-v1" ? undefined : stoppedPointer(list);
  const connection = shell?.boot?.connections.find((c) => c.id === env.connectionId);
  const cost = data.changesets?.[env.id]?.cost;
  const selectLatest = liveDeployment
    ? () => { manualChoice.current=true;setLinkedError(undefined);setLinkedDeployment(liveDeployment.id === linkedDeployment?.id ? linkedDeployment : undefined); setSelectedId(liveDeployment.id); }
    : undefined;
  const latestDisabledReason = !env.deployedRevisionId
    ? `No release is recorded for ${env.name} yet.`
    : "The recorded release is outside this history window. Load older deployments to find it.";
  const successCount = succeeded?.base === env.id ? succeeded.total : undefined;
  const empty = list && list.length === 0 && !selected && !requested;
  const auditHref = `/workspace/audit?${new URLSearchParams({ project: slug, env: env.id })}`;
  const restoreHref = buildProjectHref(slug, "deploys/restore", { env: env.id });
  const sourceHref = buildProjectHref(slug, "deploys/source", { env: env.id });
  const mode = env.managementMode;

  const stoppedLink = stopped ? (
    <LinkButton href={buildProjectHref(slug, `deploys/${encodeURIComponent(stopped.id)}`, { env: env.id })} title="Open the deployment that stopped">
      <StatusDot status="err" size={6} />
      {stopped.label}
      <ChevronRight className="h-3.5 w-3.5 text-ink-mute" aria-hidden="true" />
    </LinkButton>
  ) : null;

  return (
    <PageLayout width="view">
      <header className="mb-9 min-w-0 lg:mb-11">
        <div className="flex flex-wrap items-center gap-x-9 gap-y-4">
          <div className="flex items-center gap-3">
            <h1 className="app-page-title">Deploys</h1>
            <LinkButton
              href={auditHref}
              variant="quiet"
              size="sm"
              aria-label="Audit log"
              title="Audit log"
              className="!border-transparent !bg-transparent !px-1.5 sm:hidden"
              icon={<History className="h-[18px] w-[18px]" aria-hidden="true" />}
            >
              {null}
            </LinkButton>
          </div>
          <nav aria-label="Deploy pages" className="hidden flex-wrap items-center gap-3 sm:flex">
            <LinkButton href={sourceHref} icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}>Source activity</LinkButton>
            <LinkButton href={auditHref} icon={<History className="h-4 w-4" aria-hidden="true" />}>Audit log</LinkButton>
            {stoppedLink}
            {showLegacyRestore && <LinkButton href={restoreHref} icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}>Restore revision</LinkButton>}
          </nav>
        </div>
        <p className="mt-3 hidden flex-wrap items-center gap-x-2 text-[14px] leading-6 text-ink-mute sm:flex">
          <span>{env.name}</span>
          {hasExplicit && list ? <><span aria-hidden="true" className="text-ink-faint">/</span><span>{total} deployment record{total===1?"":"s"}</span></> : list && !error && !conflict && !linkedError && successCount !== undefined && (
            <>
              <span aria-hidden="true" className="text-ink-faint">/</span>
              <span>{successCount} successful deployment{successCount === 1 ? "" : "s"}</span>
            </>
          )}
        </p>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[14px] leading-6 text-ink-mute sm:hidden">
          <span>{env.name}</span>
          {connection && (
            <>
              <span aria-hidden="true" className="text-ink-faint">·</span>
              <span>{connection.label}{connection.region ? ` / ${connection.region}` : ""}</span>
            </>
          )}
        </p>
        <nav aria-label="Deploy pages" className="mt-5 grid grid-cols-2 gap-2.5 sm:hidden">
          <LinkButton href={sourceHref} icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}>Source activity</LinkButton>
          <Button
            variant="quiet"
            onClick={selectLatest}
            disabled={!selectLatest}
            disabledReason={latestDisabledReason}
          >
            Recorded release
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {stoppedLink}
          {showLegacyRestore && <LinkButton href={restoreHref} icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />} className={stopped ? "" : "col-span-2"}>
            Restore revision
          </LinkButton>}
        </nav>
      </header>

      {error ? <div className="mb-6 space-y-2"><ErrorNote error={error} /><Button size="sm" variant="quiet" onClick={reload}>Retry deployment history</Button></div> : null}
      {linkedError || conflict ? <ErrorNote error={linkedError??historyUnavailable()} className="mb-6" /> : null}

      {empty ? (
        <EmptyHero
          headingLevel={2}
          className="py-10"
          title={`No deployments to ${env.name} yet`}
          primary={<LinkButton variant="primary" href={buildProjectHref(slug, "", { env: env.id, panel: "review" })}>Review changes on the canvas</LinkButton>}
          secondary={{ label: "Restore a revision", href: restoreHref }}
        >
          Nothing has been applied to {env.name}. Review your pending changes on the canvas, then deploy. Each deployment shows up here with its steps and logs.
        </EmptyHero>
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[355px_minmax(0,1fr)] lg:gap-0">
          <div className="min-w-0 lg:pr-9">
            <DeploymentList
              envName={env.name}
              list={list}
              total={total}
              cursor={cursor}
              loadingOlder={loadingOlder}
              selectedId={selected?.id}
              revisionNumbers={revisionNumbers}
              revisionMessages={revisionMessages}
              liveId={liveDeployment?.id}
              onSelect={(id) => { manualChoice.current=true;setLinkedDeployment(undefined); setLinkedError(undefined); setSelectedId(id); }}
              onLoadOlder={loadOlder}
              onLatest={selectLatest}
              latestDisabledReason={latestDisabledReason}
            />
          </div>

          <section aria-label="Selected deployment" className="min-w-0 lg:min-h-[480px] lg:border-l lg:border-line lg:pl-10">
            {selected ? (
              <DeploymentDetail
                key={selected.id}
                snapshot={selected}
                currentEnvironment={env}
                openRunLog={Boolean(logTarget && selected.id === logTarget)}
                envName={env.name}
                isProd={env.class === "production"}
                environmentId={env.id}
                connectionId={env.connectionId}
                projectId={projectId}
                slug={slug}
                revisionNumbers={revisionNumbers}
                revisionMessages={revisionMessages}
                liveRelease={selected.id === liveDeployment?.id}
                recordedRevisionId={env.deployedRevisionId ?? null}
                currentMonthlyUsd={cost?.currentMonthlyUsd}
                pricingLabel={cost?.label}
                onChanged={() => {
                  reload();
                  refresh();
                }}
              />
            ) : error || linkedError || conflict ? null : (
              <Skeleton height={360} />
            )}
          </section>
        </div>
      )}

      <details className="group mt-14 border-t border-line" data-hosting-mode>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 [&::-webkit-details-marker]:hidden">
          <span className="text-[15px] font-semibold text-ink">Hosting mode</span>
          <span className="flex items-center gap-2 text-[14px] text-ink-mute">
            {mode ? MANAGEMENT_MODES[mode].short : "Not chosen"}
            <ChevronRight aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-90" />
          </span>
        </summary>
        <div className="pb-2 pt-1">
          <ManagementModePanel
            env={env}
            slug={slug}
            projectId={projectId}
            connections={shell?.boot?.connections ?? []}
            status={modeStatus}
            changeDisabledReason={shell ? gate(shell.boot?.role, "env.setManagementMode", requiredRoleOf(shell.catalog, "env.setManagementMode", NEEDS["env.setManagementMode"])) : undefined}
            onChanged={refresh}
          />
        </div>
      </details>
    </PageLayout>
  );
}

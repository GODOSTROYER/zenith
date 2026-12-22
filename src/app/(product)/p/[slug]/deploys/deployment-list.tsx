"use client";
/**
 * 08's left column, "Deployment history": every deployment to this
 * environment, newest first, as revision cards. A vertical list on desktop, a
 * horizontal two-up row on phones. Older pages load on demand ("Load older"),
 * and the count says how many are not loaded yet.
 */
import type { Deployment } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PAGE_SIZE } from "./status";
import { RevisionCard } from "./revision-card";

export interface DeploymentListProps {
  envName: string;
  /** undefined while the first page is loading */
  list: Deployment[] | undefined;
  total: number;
  cursor: string | undefined;
  loadingOlder: boolean;
  selectedId: string | undefined;
  revisionNumbers: Map<string, number>;
  revisionMessages?: Map<string, string>;
  /** id of the deployment that put the running revision there */
  liveId: string | undefined;
  onSelect: (id: string) => void;
  onLoadOlder: () => void;
  /** selects the live release; undefined when there is none to select */
  onLatest?: () => void;
  /** why "Latest release" cannot select anything */
  latestDisabledReason?: string;
}

export function DeploymentList({
  envName,
  list,
  total,
  cursor,
  loadingOlder,
  selectedId,
  revisionNumbers,
  revisionMessages,
  liveId,
  onSelect,
  onLoadOlder,
  onLatest,
  latestDisabledReason,
}: DeploymentListProps) {
  const counts=new Map<string,number>(),suffixes=new Map<string,number>();
  for(const row of list??[]){counts.set(row.revisionId,(counts.get(row.revisionId)??0)+1);const s=row.id.slice(-8);suffixes.set(s,(suffixes.get(s)??0)+1);}
  return (
    <section aria-labelledby="deploy-history-title" className="min-w-0">
      <div className="mb-5 hidden min-h-8 items-center justify-between gap-3 lg:flex">
        <h2 id="deploy-history-title" className="text-[17px] font-semibold text-ink">
          Deployment history
        </h2>
        <Button
          variant="link"
          size="sm"
          arrow
          onClick={onLatest}
          disabled={!onLatest}
          disabledReason={latestDisabledReason}
          title={`Select the release recorded for ${envName}`}
        >
          Recorded release
        </Button>
      </div>
      <h2 className="sr-only lg:hidden">Deployment history</h2>
      {!list ? (
        <div className="flex gap-3 lg:flex-col" aria-busy="true" aria-label="Loading deployment history">
          <Skeleton height={96} className="flex-1 lg:flex-none" />
          <Skeleton height={96} className="flex-1 lg:flex-none" />
        </div>
      ) : (
        <ul
          aria-label={`Deployments to ${envName}, newest first`}
          className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1 sm:-mx-8 sm:px-8 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0"
        >
          {list.map((d) => (
            <li key={d.id} className="w-[calc(50%-6px)] shrink-0 snap-start lg:w-auto">
              <RevisionCard
                deployment={d}
                attemptLabel={(counts.get(d.revisionId)??0)>1?(d.id.length>24&&suffixes.get(d.id.slice(-8))===1?"…"+d.id.slice(-8):d.id):undefined}
                revisionNumber={revisionNumbers.get(d.revisionId)}
                message={revisionMessages?.get(d.revisionId)}
                selected={selectedId === d.id}
                liveRelease={d.id === liveId}
                onSelect={() => onSelect(d.id)}
              />
            </li>
          ))}
          {cursor ? (
            <li className="flex w-[calc(50%-6px)] shrink-0 snap-start items-stretch lg:w-auto">
              <Button
                size="sm"
                variant="ghost"
                block
                busy={loadingOlder}
                onClick={onLoadOlder}
                title={`Fetch the next ${PAGE_SIZE} older deployments`}
                className="h-auto min-h-10"
              >
                Load older ({Math.max(0, total - list.length)} more)
              </Button>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";

function Rows({ n, sub = false }: { n: number; sub?: boolean }) {
  return (
    <div>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 border-b border-line py-5">
          <div className="flex items-center gap-3.5">
            <Skeleton width={12} height={12} round />
            <div className="space-y-1.5">
              <Skeleton width="7rem" />
              {sub && <Skeleton width="10rem" height={12} />}
            </div>
          </div>
          <Skeleton width="4rem" />
        </div>
      ))}
    </div>
  );
}

/** 06 while the estimate is read. */
export function UsageSkeleton() {
  return (
    <PageLayout width="document">
      <div role="status" aria-label="Loading usage">
        <div className="mb-10 flex items-center justify-between">
          <Skeleton width="7rem" height={36} />
          <Skeleton width="6.5rem" height={40} />
        </div>
        <Skeleton width="11rem" />
        <Skeleton width="8rem" height={44} className="mt-4" />
        <Skeleton width="100%" height={12} round className="mt-8" />
        <div className="mt-10">
          <Rows n={3} />
        </div>
      </div>
    </PageLayout>
  );
}

/** 42 s1 while the estimate and billing read run. */
export function BillingSkeleton() {
  return (
    <PageLayout width="document">
      <div role="status" aria-label="Loading usage and billing">
        <Skeleton width="5rem" />
        <Skeleton width="14rem" height={36} className="mt-6" />
        <Skeleton width="10rem" className="mt-3" />
        <Skeleton width="100%" height={122} className="mt-10" />
        <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1.36fr)_minmax(0,1fr)] lg:gap-12">
          <Rows n={3} sub />
          <Rows n={2} sub />
        </div>
      </div>
    </PageLayout>
  );
}

/** 42 s2 while the project's estimate is read. */
export function ProjectCostsSkeleton() {
  return (
    <PageLayout width="narrow">
      <div role="status" aria-label="Loading project costs" className="mx-auto max-w-[560px]">
        <Skeleton width="4rem" />
        <Skeleton width="9rem" height={36} className="mt-6" />
        <Skeleton width="13rem" className="mt-3" />
        <Skeleton width="100%" height={300} className="mt-8" />
        <Skeleton width="100%" height={96} className="mt-4" />
      </div>
    </PageLayout>
  );
}

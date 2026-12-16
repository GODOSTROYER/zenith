import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";

/**
 * The Projects home while it loads: the header, three cards and the recent
 * deployments rows, in the same places the real ones land. One polite
 * announcement outside the busy region, so it is not deferred.
 */
export default function Loading() {
  return (
    <div className="h-full overflow-y-auto" data-screen-loading="overview">
      <PageLayout width="view">
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          Loading overview…
        </p>
        <div aria-busy="true">
          <div aria-hidden="true">
            <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap">
              <Skeleton width={150} height={34} className="flex-1 sm:flex-none" />
              <span className="hidden flex-1 sm:block" />
              <Skeleton width={222} height={40} className="order-3 sm:order-none" />
              <Skeleton width={82} height={40} className="order-3 sm:order-none" />
              <Skeleton width={150} height={40} />
            </div>
            <div className="mt-6 grid grid-cols-1 gap-3 sm:mt-10 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="overflow-hidden rounded-card border border-line bg-bg2">
                  <div className="flex h-[58px] items-center justify-between border-b border-line px-5">
                    <Skeleton width="40%" height={16} />
                    <Skeleton width={56} height={12} />
                  </div>
                  <div className="h-[124px] bg-canvas sm:h-[164px]" />
                  <div className="flex h-16 items-center justify-between border-t border-line px-5">
                    <Skeleton width="48%" height={12} />
                    <Skeleton width={72} height={12} />
                  </div>
                </div>
              ))}
            </div>
            <Skeleton width={210} height={22} className="mt-12 sm:mt-20" />
            <div className="mt-6 border-t border-line">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex h-[68px] items-center gap-6 border-b border-line px-1">
                  <Skeleton width={18} height={18} round />
                  <Skeleton width="14%" height={13} />
                  <Skeleton width="32%" height={13} />
                  <span className="flex-1" />
                  <Skeleton width={64} height={12} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </PageLayout>
    </div>
  );
}

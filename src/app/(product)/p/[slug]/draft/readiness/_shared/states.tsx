"use client";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { Skeleton } from "@/components/ui/skeleton";

/** The two-column skeleton every 49 route shows while its reads resolve. */
export function ReleaseSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-label={label}>
      <TwoColumn
        main={
          <div className="space-y-4">
            <Skeleton height={22} width="45%" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 border-t border-line pt-4">
                <Skeleton width={36} height={36} />
                <div className="flex-1 space-y-2">
                  <Skeleton height={14} width="40%" />
                  <Skeleton height={12} width="75%" />
                </div>
              </div>
            ))}
          </div>
        }
        aside={
          <div className="space-y-3 rounded-card border border-line p-7">
            <Skeleton height={18} width="50%" />
            <Skeleton height={14} />
            <Skeleton height={14} />
            <Skeleton height={40} />
          </div>
        }
      />
    </div>
  );
}

/** No environment yet: nothing can be released anywhere. */
export function NoEnvironment({ title }: { title: string }) {
  return (
    <PageLayout>
      <h1 className="app-page-title">{title}</h1>
      <p className="mt-3 text-[14px] text-ink-mute">
        This project has no environment yet. Create one from the environment switcher to release the draft.
      </p>
    </PageLayout>
  );
}

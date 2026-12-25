/** Environment choices come only from projects in the active workspace. */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Callout } from "@/components/ui/callout";
import { EmptyState } from "@/components/ui/empty-state";
import { humanizeToken } from "@/components/platform/text";
import { cx } from "@/lib/format";
import { lifetimeNextStep } from "@/lib/env-lifetime/view";
import { loadEnvironments } from "../_lib/loaders";
import { PageState } from "../_components/page-state";
import { PlatformLinkButton, PlatformPage } from "../_components/platform-page";
export const dynamic = "force-dynamic";
const META = "Every environment in this workspace, with its stored state, autonomy and teardown review.";
export default async function EnvironmentsPage() {
  const result = await loadEnvironments();
  if ("error" in result) return <PlatformPage title="Environments" meta={META}><PageState {...result} /></PlatformPage>;
  const { context, data } = result;
  const lifetimeOf = (id: string) => data?.environments[id];
  const urgency = (id: string) => ({ expired: 0, expiring: 1, none: 2, active: 2 })[lifetimeOf(id)?.state ?? "none"];
  const environments = [...context.environments].sort((a, b) => urgency(a.id) - urgency(b.id));
  const expired = environments.filter((e) => lifetimeOf(e.id)?.state === "expired").length;
  return <PlatformPage title="Environments" meta={[META, `${environments.length} ${environments.length === 1 ? "environment" : "environments"}`]}>
    {(expired > 0 || data?.reviewsUnreadable) && <div className="space-y-3">
      {expired > 0 && <Callout tone="warn" live="off" title={`${expired} ${expired === 1 ? "environment has" : "environments have"} expired`}>
        Nothing is deleted automatically, and AWS keeps charging until {expired === 1 ? "it is" : "they are"} torn down. Open {expired === 1 ? "it" : "each one"} to tear it down or extend it.
      </Callout>}
      {data?.reviewsUnreadable && <Callout tone="info" compact>Open teardown reviews could not be checked. Expiry dates are still correct. Reload the page to try again.</Callout>}
    </div>}
    {environments.length === 0
      ? <EmptyState title="No environments in this workspace yet" body="Environments appear here once a project in this workspace has one." action={<PlatformLinkButton href="/projects">Open projects</PlatformLinkButton>} />
      : <ul className="divide-y divide-line border-y border-line">{environments.map((e) => {
        const lifetime = lifetimeOf(e.id);
        const next = lifetime && lifetimeNextStep(lifetime, context.role);
        return <li key={e.id}>
          <Link href={`/platform/environments/${encodeURIComponent(e.id)}`} className="group flex min-h-16 items-center justify-between gap-3 py-3 outline-none transition-colors hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus sm:-mx-3 sm:px-3">
            <span className="min-w-0">
              <span className="block break-words text-[14px] font-medium text-ink">{e.name}</span>
              <span className="block text-[13px] text-ink-mute">{humanizeToken(e.class)}</span>
              {lifetime && <span className={cx("mt-1 block text-[13px]", next ? "text-warn" : "text-ink-mute")}>{lifetime.text}{lifetime.reviewOpenedAt && " Teardown review is open."}</span>}
              {next && <span className="block text-[13px] text-ink">{next}</span>}
            </span>
            <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-mute" />
          </Link>
        </li>;
      })}</ul>}
  </PlatformPage>;
}

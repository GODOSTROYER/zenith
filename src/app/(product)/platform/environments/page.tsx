/** Environment choices come only from projects in the active workspace. */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { humanizeToken } from "@/components/platform/text";
import { loadPage } from "../_lib/loaders";
import { PageState } from "../_components/page-state";
import { PlatformLinkButton, PlatformPage } from "../_components/platform-page";
export const dynamic = "force-dynamic";
const META = "Every environment in this workspace, with its stored state, autonomy and teardown review.";
export default async function EnvironmentsPage() {
  const result = await loadPage(async () => null);
  if ("error" in result) return <PlatformPage title="Environments" meta={META}><PageState {...result} /></PlatformPage>;
  const environments = result.context.environments;
  return <PlatformPage title="Environments" meta={[META, `${environments.length} ${environments.length === 1 ? "environment" : "environments"}`]}>
    {environments.length === 0
      ? <EmptyState title="No environments in this workspace yet" body="Environments appear here once a project in this workspace has one." action={<PlatformLinkButton href="/projects">Open projects</PlatformLinkButton>} />
      : <ul className="divide-y divide-line border-y border-line">{environments.map((e) => <li key={e.id}>
        <Link href={`/platform/environments/${encodeURIComponent(e.id)}`} className="group flex min-h-16 items-center justify-between gap-3 py-3 outline-none transition-colors hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus sm:-mx-3 sm:px-3">
          <span className="min-w-0"><span className="block text-[14px] font-medium text-ink">{e.name}</span><span className="block text-[13px] text-ink-mute">{humanizeToken(e.class)}</span></span>
          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-mute" />
        </Link>
      </li>)}</ul>}
  </PlatformPage>;
}

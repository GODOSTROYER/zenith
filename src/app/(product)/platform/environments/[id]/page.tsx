/** Persisted desired/observed/runtime and drift state; autonomy is read by the same broker as REST. */
import Link from "next/link";
import { Search as SearchIcon } from "lucide-react";
import { humanizeToken } from "@/components/platform/text";
import { loadEnvironment, one, type Search } from "../../_lib/loaders";
import { PageState } from "../../_components/page-state";
import { PlatformLinkButton, PlatformPage, TEXT_LINK } from "../../_components/platform-page";
import { EnvironmentExpiry } from "./environment-expiry";
import { EnvironmentState } from "./environment-state";
import { EnvironmentAutonomy } from "./environment-autonomy";
import { EnvironmentTeardown } from "./environment-teardown";
import { EnvironmentTeardownReview } from "./environment-teardown-review";
export const dynamic = "force-dynamic";
const BACK = { href: "/platform/environments", label: "Environments" };
export default async function EnvironmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const result = await loadEnvironment(id, one(search, "cursor"));
  if ("error" in result) return <PlatformPage back={BACK} title="Environment"><PageState {...result} /></PlatformPage>;
  const { data, context } = result;
  const environment = context.environments.find((e) => e.id === id);
  const name = environment?.name ?? id;
  return <PlatformPage back={BACK} title={name} meta={environment ? [humanizeToken(environment.class), ...(data.lifetime?.state === "active" ? [data.lifetime.text.replace(/\.$/, "")] : [])] : undefined} evidence
    actions={<PlatformLinkButton href={`/platform/environments/${encodeURIComponent(id)}/incidents`} icon={<SearchIcon />}>Investigations</PlatformLinkButton>}>
    {data.lifetime && <EnvironmentExpiry summary={data.lifetime} role={context.role} environmentId={id} projectSlug={data.lifetime.projectSlug} />}
    <div className="space-y-3">
      <EnvironmentState key={one(search, "cursor") ?? "first"} resources={data.resources} drift={data.drift} />
      {(data.resources.nextCursor || one(search, "cursor")) && <div className="flex flex-wrap gap-4 text-[14px] font-medium">
        {data.resources.nextCursor && <Link className={TEXT_LINK} href={`/platform/environments/${encodeURIComponent(id)}?cursor=${encodeURIComponent(data.resources.nextCursor)}`}>Next resources</Link>}
        {one(search, "cursor") && <Link className={TEXT_LINK} href={`/platform/environments/${encodeURIComponent(id)}`}>First resources</Link>}
      </div>}
    </div>
    <EnvironmentAutonomy key={data.autonomy.version} initial={data.autonomy} workspaceId={context.workspaceId} viewerRole={context.role} environmentName={name} />
    <section id="teardown" tabIndex={-1} className="app-panel scroll-mt-20 p-5" aria-label="Read-only teardown review">
      <h2 className="mb-3 text-[16px] font-semibold text-ink">Review teardown</h2>
      <EnvironmentTeardownReview key={`${context.workspaceId}:${id}:${context.role}`} workspaceId={context.workspaceId} environmentId={id} viewerRole={context.role} />
    </section>
    <EnvironmentTeardown workspaceId={context.workspaceId} environmentId={id} viewerRole={context.role} environmentName={environment?.name} />
  </PlatformPage>;
}

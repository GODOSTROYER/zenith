/** Workspace operations, filtered and paginated through the same broker read as REST. */
import Link from "next/link";
import { OperationStatusBadge } from "@/components/platform/operation-status";
import { humanizeToken } from "@/components/platform/text";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { loadOperations, one, OPERATION_STATUSES, type Search } from "./_lib/loaders";
import { PageState } from "./_components/page-state";
import { PlatformPage, TEXT_LINK } from "./_components/platform-page";
export const dynamic = "force-dynamic";
const META = "Running and recent operations in this workspace, newest first.";
export default async function OperationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const result = await loadOperations(params);
  if ("error" in result) return <PlatformPage title="Operations" meta={META}><PageState {...result} /></PlatformPage>;
  const { data, context } = result;
  const next = new URLSearchParams();
  for (const key of ["status", "environmentId"]) { const value = one(params, key); if (value) next.set(key, value); }
  if (data.nextCursor) next.set("cursor", data.nextCursor);
  return <PlatformPage title="Operations" meta={META} evidence>
    <form action="/platform" className="flex flex-wrap items-end gap-3">
      <div className="w-full sm:w-56"><Field label="Status"><Select name="status" defaultValue={one(params, "status") ?? ""} options={[{ value: "", label: "All statuses" }, ...OPERATION_STATUSES.map((s) => ({ value: s, label: humanizeToken(s) }))]} /></Field></div>
      <div className="w-full sm:w-56"><Field label="Environment"><Select name="environmentId" defaultValue={one(params, "environmentId") ?? ""} options={[{ value: "", label: "All environments" }, ...context.environments.map((e) => ({ value: e.id, label: e.name }))]} /></Field></div>
      <Button type="submit" variant="quiet">Apply filters</Button>
    </form>
    {data.items.length === 0 ? <p className="text-[14px] text-ink-mute">No operations match these filters.</p> : <ul className="divide-y divide-line border-y border-line">{data.items.map((op) => <li key={op.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0"><Link href={`/platform/operations/${encodeURIComponent(op.id)}`} className="text-[14px] font-medium text-ink underline-offset-4 hover:underline">{op.proposal.summary}</Link><p className="mt-0.5 text-[13px] text-ink-mute">{context.environments.find((e) => e.id === op.environmentId)?.name ?? op.environmentId ?? "Workspace"} · {op.principal.name} · <time dateTime={op.createdAt}>{op.createdAt}</time></p></div><OperationStatusBadge status={op.status} />
    </li>)}</ul>}
    {data.nextCursor && <Link href={`/platform?${next}`} className={`text-[14px] font-medium ${TEXT_LINK}`}>Next page</Link>}
  </PlatformPage>;
}

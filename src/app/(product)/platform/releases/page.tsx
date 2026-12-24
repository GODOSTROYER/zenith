/** Release pipelines: one row per image digest moving through one service. Read-only list. */
import Link from "next/link";
import { platformReleaseSafety } from "@/lib/platform/release-safety";
import { loadPage } from "../_lib/loaders";
import { PageState } from "../_components/page-state";
import { PlatformPage } from "../_components/platform-page";

export const dynamic = "force-dynamic";

/** "blocked_approval" → "Blocked approval": sentence case for stored state tokens. */
const sentence = (s: string) => { const t = s.replaceAll("_", " "); return t.charAt(0).toUpperCase() + t.slice(1); };

export default async function ReleasesPage() {
  const result = await loadPage(async (context) => {
    const svc = await platformReleaseSafety();
    return svc ? svc.list(context.workspaceId, { limit: 100 }) : null;
  });
  const header = { title: "Releases", meta: <span className="block max-w-[70ch]">Each release binds one image digest to one service. A data or contract migration needs a separate approval from a person other than the requester: approve it on the release page, then deploy again.</span> };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  const releases = result.data;
  return (
    <PlatformPage {...header} evidence>
      {releases === null ? (
        <PageState error="The platform store is not configured, so release records are unavailable." />
      ) : releases.length === 0 ? (
        <p className="text-[14px] text-ink-mute">No releases recorded yet. They appear when a deployment rolls out a service.</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Release pipelines"><table className="w-full min-w-[720px] text-left text-[14px]">
          <caption className="sr-only">Release pipelines, newest first</caption>
          <thead>
            <tr className="border-b border-line text-[13px] text-ink-mute">
              <th scope="col" className="py-2 pr-4 font-medium">Service</th>
              <th scope="col" className="pr-4 font-medium">Kind</th>
              <th scope="col" className="pr-4 font-medium">State</th>
              <th scope="col" className="pr-4 font-medium">Digest</th>
              <th scope="col" className="pr-4 font-medium">Migration</th>
              <th scope="col" className="font-medium">Updated</th>
            </tr>
          </thead>
          <tbody>
            {releases.map((r) => (
              <tr key={r.id} className="border-b border-line">
                <td className="py-3 pr-4"><Link className="font-medium text-ink underline-offset-4 hover:underline" href={`/platform/releases/${encodeURIComponent(r.id)}`}>{r.serviceAddress}</Link></td>
                <td className="pr-4">{r.kind === "rollback" ? "Code rollback" : "Release"}</td>
                <td className="pr-4">{sentence(r.state)}</td>
                <td className="pr-4 font-mono text-[13px]">{r.imageDigest.slice(0, 19)}</td>
                <td className="pr-4">{r.migration.class === "none" ? "None" : `${r.migration.class} (${r.migration.status.replaceAll("_", " ")})`}</td>
                <td className="text-ink-mute">{new Date(r.updatedAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </PlatformPage>
  );
}

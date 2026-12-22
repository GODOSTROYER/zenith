/**
 * One project as a compact row — the Projects home's list view (01, list
 * toggle). Same facts as the card, one line each; an empty project's row goes
 * straight to adding its first service.
 */
import { ListRow } from "@/components/ui/list-row";
import { StatusBadge } from "@/components/ui/status-badge";
import { PROJECT_STATUS_TONE, PROJECT_STATUS_WORD, type HomeProject } from "@/lib/view/workspace-home-model";
import { HostingLabel, PRICE_TITLE, priceText, servicesWord } from "./project-card";

/** name · status · hosting · count · price — shared by every row so the columns align */
export const PROJECT_ROW_TEMPLATE = "minmax(0,1.6fr) minmax(0,1fr) minmax(0,1.4fr) minmax(0,1fr) auto";

export function ProjectCardRow({ project: p, resumeGithub = false }: { project: HomeProject; resumeGithub?: boolean }) {
  const empty = p.status === "empty";
  const price = priceText(p);
  return (
    <li data-tour="project-card"><ListRow
      as="div"
      href={empty ? `/p/${p.slug}/setup${resumeGithub ? "/github" : ""}` : `/p/${p.slug}`}
      template={PROJECT_ROW_TEMPLATE}
      title={p.name}
      columns={[
        <StatusBadge key="status" tone={PROJECT_STATUS_TONE[p.status]}>
          {PROJECT_STATUS_WORD[p.status]}
        </StatusBadge>,
        empty ? null : <HostingLabel key="hosting" hosting={p.hosting} />,
        servicesWord(p.nodeCount),
      ]}
      trailing={
        empty ? (
          <span className={resumeGithub ? "font-semibold text-signal-text underline underline-offset-4" : "font-semibold text-signal-text"}>{resumeGithub ? "Resume GitHub import" : "Add your first service"}</span>
        ) : (
          <span
            className={p.basis === "deployed" ? "tnum font-medium text-ink" : undefined}
            title={p.basis === "deployed" ? PRICE_TITLE : undefined}
          >
            {price}
          </span>
        )
      }
      className="px-1 sm:px-3"
    /></li>
  );
}

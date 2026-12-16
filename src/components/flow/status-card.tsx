import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export interface StatusCardProps {
  /** the service's mark, ~26px (04c GitHub) */
  mark: ReactNode;
  /** the service: "Web service" */
  title: ReactNode;
  /** where it comes from: "GitHub repository" */
  source?: ReactNode;
  /** status word with its dot: `<StatusBadge tone="running">Deploying</StatusBadge>`; announced politely when it changes */
  status: ReactNode;
  /** right end of the footer: "$8 / month" — keep the `est.` honesty label where it is an estimate (D2) */
  price?: ReactNode;
  /** heading level of `title` under the page's H1 */
  headingLevel?: "h2" | "h3";
  className?: string;
}

/** The small centred service card of the first-deploy screens (04c deploying, 04d live, 04e stopped). */
export function StatusCard({ mark, title, source, status, price, headingLevel: Heading = "h2", className }: StatusCardProps) {
  return (
    <section className={cx("mx-auto w-full max-w-[316px] rounded-card border border-line bg-bg2 p-5 text-left shadow-card", className)}>
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex shrink-0 items-center text-ink">{mark}</span>
        <Heading className="min-w-0 text-[18px] font-semibold leading-6 text-ink [overflow-wrap:anywhere]">{title}</Heading>
      </div>
      {source && <p className="mt-4 text-[14px] text-ink-mute">{source}</p>}
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4 text-[13px]">
        <span aria-live="polite" className="min-w-0">
          {status}
        </span>
        {price && <span className="shrink-0 font-medium text-ink tabular-nums">{price}</span>}
      </div>
    </section>
  );
}

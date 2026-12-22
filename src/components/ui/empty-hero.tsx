import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/format";

export interface EmptyHeroLink {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface EmptyHeroProps {
  /** artwork above the title (the stacked-plus illustration on 02 and 04) */
  illustration?: ReactNode;
  /** the artwork holds links, so it is not hidden from assistive technology */
  illustrationInteractive?: boolean;
  /** "Create your first project" */
  title: ReactNode;
  /** one sentence under the title */
  children?: ReactNode;
  /** the main action, usually a primary `Button` */
  primary?: ReactNode;
  /** the quiet arrow link under it: "→ Explore sample projects" */
  secondary?: EmptyHeroLink;
  /** heading level; 1 when the hero is the page's only heading */
  headingLevel?: 1 | 2;
  /** content under the actions (04's choice list) */
  footer?: ReactNode;
  className?: string;
}

/** Centred first-run hero: illustration, title, body, primary action, secondary link (02, 04). */
export function EmptyHero({
  illustration,
  illustrationInteractive = false,
  title,
  children,
  primary,
  secondary,
  headingLevel = 1,
  footer,
  className,
}: EmptyHeroProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const linkCls =
    "inline-flex items-center gap-2 rounded-ctl text-[13.5px] text-ink-mute hover:text-ink [@media(pointer:coarse)]:min-h-11";
  const link = secondary && (
    <>
      <ArrowRight aria-hidden="true" className="h-4 w-4" />
      {secondary.label}
    </>
  );
  return (
    <section className={cx("mx-auto flex w-full max-w-[520px] flex-col items-center text-center", className)}>
      {illustration && (
        <div aria-hidden={illustrationInteractive ? undefined : true} data-empty-art="" className="mb-7 flex w-full justify-center">
          {illustration}
        </div>
      )}
      <div className="contents" data-empty-copy="">
        <Heading className="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-ink sm:text-[32px]">
          {title}
        </Heading>
        {children != null && (
          <p data-empty-description="" className="mt-3 max-w-[440px] text-[15px] leading-6 text-ink-mute">{children}</p>
        )}
        {(primary || secondary) && (
          <div data-empty-actions="" className="mt-9 flex flex-col items-center gap-5">
            {primary}
            {secondary &&
              (secondary.href ? (
                <Link href={secondary.href} className={linkCls}>
                  {link}
                </Link>
              ) : (
                <button type="button" onClick={secondary.onClick} className={linkCls}>
                  {link}
                </button>
              ))}
          </div>
        )}
        {footer && <div data-empty-footer="" className="mt-9 w-full text-left">{footer}</div>}
      </div>
    </section>
  );
}

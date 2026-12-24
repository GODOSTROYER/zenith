"use client";
/**
 * The in-page section list for project settings. Styled like the workspace
 * Settings sub-navigation (`components/shell/settings-nav.tsx`): a column of
 * rounded items on desktop, one horizontal scroller on phones. The items are
 * anchors on this page, so the current one is `aria-current="location"`.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { cx } from "@/lib/format";
import styles from "./settings.module.css";

const ITEM =
  "flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-ctl px-2.5 text-[14px] outline-none " +
  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] " +
  "focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:min-h-11";

export function SettingsNavigation({ sections, scrollRoot }: {
  sections: { id: string; label: string }[];
  scrollRoot: RefObject<HTMLDivElement | null>;
}) {
  const [active, setActive] = useState<string | undefined>(sections[0]?.id);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const root = scrollRoot.current;
    if (!root) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const boundary = root.getBoundingClientRect().top + 112;
      let current: string | undefined = sections[0]?.id;
      for (const section of sections) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= boundary) current = section.id;
      }
      // The last section can be shorter than the viewport.
      if (root.scrollHeight - root.scrollTop - root.clientHeight < 2) current = sections.at(-1)?.id;
      setActive(current);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    root.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [scrollRoot, sections]);

  // On phones the list scrolls sideways: keep the current item in view.
  useEffect(() => {
    const root = list.current;
    const link = root?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!root || !link || root.scrollWidth <= root.clientWidth) return;
    if (link.offsetLeft < root.scrollLeft) root.scrollLeft = link.offsetLeft;
    else if (link.offsetLeft + link.offsetWidth > root.scrollLeft + root.clientWidth) {
      root.scrollLeft = link.offsetLeft + link.offsetWidth - root.clientWidth;
    }
  }, [active]);

  return (
    <nav className={styles.navigation} aria-label="Settings sections">
      <ul
        ref={list}
        className="flex gap-1 overflow-x-auto py-2 [scrollbar-width:none] lg:flex-col lg:gap-0.5 lg:overflow-visible lg:py-0"
      >
        {sections.map((section) => {
          const current = active === section.id;
          return (
            <li key={section.id} className="shrink-0">
              <a
                href={`#${section.id}`}
                aria-current={current ? "location" : undefined}
                onClick={() => setActive(section.id)}
                className={cx(
                  ITEM,
                  current ? "bg-signal-dim font-medium text-signal-text" : "text-ink-mute hover:bg-inset hover:text-ink"
                )}
              >
                {section.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

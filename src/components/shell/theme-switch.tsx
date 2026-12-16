"use client";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { chooseTheme, useTheme } from "@/lib/client/theme-store";
import { cx } from "@/lib/format";

/** The theme the document is painted in right now (System and AMOLED resolved). */
function paintedDark(): boolean {
  return document.documentElement.getAttribute("data-theme") !== "light";
}

/**
 * The top bar's moon / sun: one press between Light and Dark, as drawn. The
 * full choice — AMOLED and System included (D7) — is in the avatar menu.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const preference = useTheme();
  const [dark, setDark] = useState<boolean | null>(null);
  // Read after paint: the server cannot know the stored or system theme.
  useEffect(() => setDark(paintedDark()), [preference]);
  const label = dark === false ? "Switch to dark theme" : "Switch to light theme";
  const Icon = dark === false ? Moon : Sun;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = paintedDark() ? "light" : "dark";
        chooseTheme(next);
        setDark(next === "dark");
      }}
      className={cx(
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-mute outline-none",
        "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] hover:bg-inset hover:text-ink",
        "focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11",
        className
      )}
    >
      <Icon className={cx("h-[18px] w-[18px]", dark === null && "opacity-0")} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

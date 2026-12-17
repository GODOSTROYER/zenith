"use client";
import { Moon, Sun } from "lucide-react";
import { chooseTheme } from "@/lib/client/theme-store";
import { cx } from "@/lib/format";
import { BAR_ICON } from "./chrome-styles";

/**
 * The top bar's moon / sun: one press between Light and Dark, as drawn. The
 * full choice — AMOLED and System included (D7) — is in the avatar menu.
 * CSS decides which icon shows, from the painted theme, so the server render
 * is already right and nothing flickers.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() =>
        chooseTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light")
      }
      className={cx(BAR_ICON, className)}
    >
      <span className="theme-when-light">
        <Moon className="h-[19px] w-[19px]" strokeWidth={1.75} aria-hidden="true" />
        <span className="sr-only">Switch to dark theme</span>
      </span>
      <span className="theme-when-dark">
        <Sun className="h-[19px] w-[19px]" strokeWidth={1.75} aria-hidden="true" />
        <span className="sr-only">Switch to light theme</span>
      </span>
    </button>
  );
}

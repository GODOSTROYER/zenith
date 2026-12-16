"use client";
import { useCallback, useState } from "react";
import { Check, Eclipse, Monitor, Moon, Sun } from "lucide-react";
import { chooseTheme, useTheme } from "@/lib/client/theme-store";
import type { Theme } from "@/lib/theme";
import { Button, type ButtonSize } from "./button";
import { MenuItem, Popover } from "./popover";

export type { Theme } from "@/lib/theme";

const OPTIONS: { value: Theme; label: string; icon: typeof Sun; hint: string }[] = [
  { value: "light", label: "Light", icon: Sun, hint: "Always light" },
  { value: "dark", label: "Dark", icon: Moon, hint: "Always dark" },
  { value: "amoled", label: "AMOLED Dark", icon: Eclipse, hint: "True-black surfaces" },
  { value: "system", label: "System", icon: Monitor, hint: "Follows your OS" },
];

/**
 * The four preferences as menu rows. The avatar menu embeds these directly
 * inside its own Popover; ThemeToggle wraps them in one of its own.
 */
export function ThemeMenuItems({ onChosen }: { onChosen?: (theme: Theme) => void }) {
  const theme = useTheme();
  return (
    <>
      {OPTIONS.map((o) => (
        <MenuItem
          key={o.value}
          checked={o.value === theme}
          icon={<o.icon className="h-4 w-4" aria-hidden="true" />}
          hint={
            o.value === theme ? (
              <Check className="h-4 w-4 text-signal-text" aria-label="current" />
            ) : undefined
          }
          description={o.hint}
          onClick={() => {
            chooseTheme(o.value);
            onChosen?.(o.value);
          }}
        >
          {o.label}
        </MenuItem>
      ))}
    </>
  );
}

/** Light ↔ Dark in one press, as the top bar draws it. AMOLED and System live in the menu. */
function ThemeFlip({ size }: { size: ButtonSize }) {
  // The painted document decides, so System and AMOLED flip to the opposite of what is shown.
  const flip = () =>
    chooseTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light");
  return (
    <Button
      variant="ghost"
      size={size}
      onClick={flip}
      icon={
        <>
          <span className="theme-when-light">
            <Moon className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="sr-only">Switch to dark theme</span>
          </span>
          <span className="theme-when-dark">
            <Sun className="h-[18px] w-[18px]" aria-hidden="true" />
            <span className="sr-only">Switch to light theme</span>
          </span>
        </>
      }
    />
  );
}

/**
 * All selector instances share the document preference. ThemeSync owns system
 * and storage listeners, so they remain active on routes without a selector.
 *
 * `iconOnly` is the top-bar presentation: one moon/sun button that flips
 * between Light and Dark. Without it, the button opens the full menu
 * (Light, Dark, AMOLED Dark, System).
 */
export function ThemeToggle({ size = "sm", iconOnly = false }: { size?: ButtonSize; iconOnly?: boolean }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  if (iconOnly) return <ThemeFlip size={size} />;

  const current = OPTIONS.find((o) => o.value === theme) ?? OPTIONS[1];
  const Icon = current.icon;

  return (
    <Popover
      open={open}
      onClose={close}
      label="Theme"
      width={232}
      trigger={
        <Button
          variant="ghost"
          size={size}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Theme: ${current.label}`}
          title={`Theme: ${current.label}`}
          onClick={() => setOpen((o) => !o)}
          icon={<Icon className="h-4 w-4" aria-hidden="true" />}
        />
      }
    >
      <ThemeMenuItems onChosen={close} />
    </Popover>
  );
}

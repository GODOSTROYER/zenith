"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, type InputHTMLAttributes } from "react";
import { Search } from "lucide-react";
import { cx } from "@/lib/format";
import { Kbd } from "./kbd";

export interface SearchFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "size" | "value" | "defaultValue"> {
  /** accessible name: "Search projects" (the placeholder is not a label) */
  label: string;
  value?: string;
  defaultValue?: string;
  /** receives the new text */
  onValueChange?: (value: string) => void;
  /** show the trailing `/` hint (01, 12) */
  showShortcut?: boolean;
  /** focus this field when "/" is pressed outside any text field; at most one per page */
  focusOnSlash?: boolean;
  /** `md` 40px (01, 12); `lg` 44px (30 filter bar) */
  size?: "md" | "lg";
  /** class for the outer bordered box */
  className?: string;
}

function typingInto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/** Search input with a leading magnifier and an optional `/` hint (01, 12, 30). */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { label, value, defaultValue, onValueChange, showShortcut = false, focusOnSlash = false, size = "md", className, placeholder, ...rest },
  ref
) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current as HTMLInputElement);

  useEffect(() => {
    if (!focusOnSlash) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (typingInto(e.target)) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [focusOnSlash]);

  return (
    <div
      className={cx(
        "ui-input flex min-w-0 items-center gap-2.5 rounded-ctl border border-control-line bg-bg2 px-3.5 text-ink",
        "hover:border-line-strong",
        // a 2px orange edge while focused, not only the 1px one inputs share (F-kit item 8)
        "focus-within:shadow-[inset_0_0_0_1px_var(--focus),0_0_0_3px_var(--signal-dim)]!",
        size === "md" ? "h-10" : "h-11",
        className
      )}
    >
      <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-ink" />
      <input
        {...rest}
        ref={input}
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        defaultValue={defaultValue}
        onChange={(e) => onValueChange?.(e.target.value)}
        aria-keyshortcuts={focusOnSlash ? "/" : undefined}
        className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:font-medium placeholder:text-ink-mute [&::-webkit-search-cancel-button]:hidden"
      />
      {showShortcut && (
        <span aria-hidden="true" className="inline-flex">
          <Kbd className="border-0 bg-transparent px-0 text-[14px] text-ink-mute">/</Kbd>
        </span>
      )}
    </div>
  );
});

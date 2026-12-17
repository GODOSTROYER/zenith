"use client";
/**
 * The top-bar "Connect services" and "Find service" actions of the canvas (05).
 * Rendered through `TopBarActions` by the canvas, so they exist only while the
 * canvas is on screen. Find is the old map search moved into a popover; its
 * shortcut is `f` (⌘K stays the command palette, "/" is Gimbal — D14).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Popover } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { cx } from "@/lib/format";

export interface FindableNode {
  id: string;
  name: string;
  /** "Web service", "PostgreSQL" … */
  detail?: string;
}

/** Case-insensitive name match, in the order given (the keyboard order of the graph). */
export function findNodes(nodes: readonly FindableNode[], query: string): FindableNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];
  return nodes.filter((n) => n.name.toLowerCase().includes(q) || n.detail?.toLowerCase().includes(q));
}

function typingInto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

export interface FindServiceProps {
  nodes: readonly FindableNode[];
  onPick: (id: string) => void;
  /** compact icon-only trigger (phones) */
  compact?: boolean;
}

export function FindService({ nodes, onPick, compact = false }: FindServiceProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const results = useMemo(() => findNodes(nodes, query), [nodes, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "f" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typingInto(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) requestAnimationFrame(() => field.current?.focus());
    else setQuery("");
  }, [open]);

  const pick = (id: string) => {
    setOpen(false);
    onPick(id);
  };

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label="Find service"
      role="dialog"
      width={320}
      trigger={
        <Button
          variant="quiet"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={compact ? "Find service" : undefined}
          title="Find service (F)"
          icon={<Search className="h-4 w-4" aria-hidden="true" />}
          onClick={() => setOpen((v) => !v)}
        >
          {compact ? null : "Find service"}
        </Button>
      }
    >
      <form
        className="p-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (results[0]) pick(results[0].id);
        }}
      >
        <SearchField ref={field} label="Find a service by name" placeholder="Find a service" value={query} onValueChange={setQuery} />
      </form>
      <ul className="max-h-[320px] overflow-y-auto pb-1" aria-label="Services and resources">
        {results.length === 0 ? (
          <li className="px-3.5 py-3 text-[13px] text-ink-mute">Nothing on this canvas matches “{query.trim()}”.</li>
        ) : (
          results.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => pick(n.id)}
                className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[14px] text-ink outline-none hover:bg-inset focus-visible:bg-inset"
              >
                <span className="min-w-0 truncate">{n.name}</span>
                {n.detail && <span className="shrink-0 text-[12px] text-ink-faint">{n.detail}</span>}
              </button>
            </li>
          ))
        )}
      </ul>
      <p className="border-t border-line px-3.5 py-2 text-[12px] text-ink-faint">
        Press <Kbd>F</Kbd> on the canvas to open this.
      </p>
    </Popover>
  );
}

export interface ConnectServicesButtonProps {
  /** connect mode is on */
  active: boolean;
  onToggle: () => void;
  disabled?: boolean;
  compact?: boolean;
  /** Short visible label in the phone dock (the accessible name remains explicit). */
  shortLabel?: boolean;
  className?: string;
}

/** "Connect services": toggles the canvas's connect mode (pick two nodes, preview the binding). */
export function ConnectServicesButton({ active, onToggle, disabled, compact = false, shortLabel = false, className }: ConnectServicesButtonProps) {
  return (
    <Button
      variant="quiet"
      aria-pressed={active}
      aria-label={compact || shortLabel ? (active ? "Stop connecting" : "Connect services") : undefined}
      disabled={disabled}
      disabledReason={disabled ? "Add at least two services or resources to connect them." : undefined}
      icon={<Link2 className="h-4 w-4" aria-hidden="true" />}
      onClick={onToggle}
      className={cx(active && "border-signal bg-signal-dim", className)}
    >
      {compact ? null : shortLabel ? (active ? "Stop" : "Connect") : active ? "Stop connecting" : "Connect services"}
    </Button>
  );
}

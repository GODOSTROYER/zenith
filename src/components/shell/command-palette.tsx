"use client";
/**
 * ⌘K / Ctrl-K — every screen and every registered action, in one list.
 *
 * The action rows come from the real `actionRegistry()`, serialised by the
 * bootstrap endpoint, so this list cannot drift from what the
 * engine will accept: the title, risk and required role shown here are the ones
 * `runAction` enforces. A row the caller's role forbids is disabled and says
 * which role it needs and which one they have, rather than sending them
 * somewhere that will refuse them.
 *
 * Actions are not executed from here — an action needs a plan-first surface and
 * a scope. Each action row navigates to the screen that owns it and says which
 * screen that is, so the row does exactly what it claims.
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Kbd } from "@/components/ui/kbd";
import { RiskBadge } from "@/components/ui/risk-badge";
import { useModal } from "@/components/ui/use-modal";
import { useShell, type ActionEntry } from "@/components/shell/shell-context";
import { cx } from "@/lib/format";
import { roleReaches } from "@/lib/domain/roles";
import {
  AVATAR_MENU,
  PROJECT_LEGACY,
  PROJECT_MORE,
  PROJECT_VIEWS,
  projectEntryHref,
  projectPath,
  projectSlugOf,
  SETTINGS_PAGES,
  WORKSPACE_EXTRA,
  WORKSPACE_TABS,
} from "./destinations";

/** Lives with the rest of the shell's data contract; re-exported for callers. */
export type { ActionEntry };

type Role = ActionEntry["requiredRole"];


/** `query` is appended to the project path, e.g. `panel=gimbal` for a canvas panel. */
type ActionDestination = { seg: string; detail?: string; query?: string } | { href: string; label: string };

/** Gimbal is the canvas's `gimbal` panel (the old Navigator page redirects there). */
const GIMBAL: ActionDestination = { seg: "", query: "panel=gimbal", detail: "Gimbal" };

/** The project destination that owns each action category — where its row navigates. */
const CATEGORY_SEG: Record<string, string> = {
  project: "settings",
  system: "",
  secrets: "",
  deploy: "deploys",
  environment: "settings",
  connection: "settings",
  operations: "",
};

const PROJECT_SCREENS = [...PROJECT_VIEWS, ...PROJECT_MORE, ...PROJECT_LEGACY];
const NEW_PROJECT = WORKSPACE_EXTRA.find((entry) => entry.id === "new-project")!;

/** "settings#alerts" → "Project settings", from the one navigation table. */
function screenLabel(seg: string): string {
  const base = seg.split("#", 1)[0];
  return PROJECT_SCREENS.find((entry) => entry.seg === base)?.label ?? base;
}

/**
 * Categories describe the registry, not UI ownership: "operations" includes
 * graph operations, security, alert rules and delivery channels. Resolve
 * existing action families first; retain the category fallback for new entries.
 */
function actionDestination(action: ActionEntry, hasProject: boolean): ActionDestination {
  const create = { href: NEW_PROJECT.href, label: "New project" };
  if (action.id === "project.create") return create;
  if (action.id === "project.applyBlueprint" || action.id === "project.importCompose") {
    return hasProject ? { seg: "" } : create;
  }
  if (action.id === "project.importResources") return { seg: "" };
  if (action.id === "project.updateManifest") return { seg: "source" };
  if (action.id === "project.delete") return { seg: "settings#danger", detail: "Danger zone" };
  if (action.id.startsWith("alerts.")) {
    return /^alerts\.(create|update|delete|test)Channel$/.test(action.id)
      ? { seg: "settings#alerts", detail: "Alert delivery" }
      : { seg: "observe#alerts", detail: "Alerts" };
  }
  if (action.id.startsWith("security.")) return { seg: "security" };
  if (action.id.startsWith("connection.")) {
    return action.id === "connection.create" && !hasProject
      ? { href: "/onboarding?step=2", label: "Onboarding — Connections" }
      : { seg: "settings#connections", detail: "Connections" };
  }
  if (action.id.startsWith("env.")) return { seg: "settings#environments", detail: "Environments" };
  if (action.id === "system.rotateSecret") return { seg: "settings#secrets", detail: "Secrets" };
  if (action.id === "ops.investigate" || action.category === "navigator") return GIMBAL;
  return { seg: CATEGORY_SEG[action.category] ?? "" };
}

export interface PaletteRow {
  key: string;
  title: string;
  /** where it goes, in words — the row's promise */
  where: string;
  href?: string;
  group: "Screens" | "Actions";
  risk?: ActionEntry["risk"];
  /** set when the row cannot be used, and says why */
  blocked?: string;
  /** lower-cased haystack for the query */
  search: string;
}

/** Workspace screens, in the order the chrome shows them. */
const WORKSPACE_SCREENS = [...WORKSPACE_TABS, ...WORKSPACE_EXTRA, ...SETTINGS_PAGES, ...AVATAR_MENU];

/**
 * Pure so it can be tested without a DOM: screens first, then every action with
 * its destination and, when the role forbids it, the reason. Actions land in
 * `projects[0]`, so the caller puts the project being looked at there.
 * Every screen row comes from `destinations.ts`.
 */
export function paletteRows(
  catalog: ActionEntry[],
  projects: { name: string; slug: string }[],
  role: Role | null
): PaletteRow[] {
  const rows: PaletteRow[] = WORKSPACE_SCREENS.map((entry) => ({
    key: `screen:${entry.id}`,
    title: entry.label,
    where: entry.description ?? entry.href,
    href: entry.href,
    group: "Screens",
    search: `${entry.label} ${entry.href} ${entry.description ?? ""}`.toLowerCase(),
  }));

  for (const p of projects)
    for (const t of PROJECT_SCREENS)
      rows.push({
        key: `screen:${p.slug}:${t.seg}`,
        title: `${p.name} — ${t.label}`,
        where: projectEntryHref(t, p.slug),
        href: projectEntryHref(t, p.slug),
        group: "Screens",
        search: `${p.name} ${p.slug} ${t.label}`.toLowerCase(),
      });

  const project = projects[0];
  for (const a of catalog) {
    const destination = actionDestination(a, !!project);
    const standalone = "href" in destination;
    const label = standalone
      ? destination.label
      : `${screenLabel(destination.seg)}${destination.detail ? ` — ${destination.detail}` : ""}`;
    const blocked = !project && !standalone
      ? "No project in this workspace yet — create one first."
      : role && !roleReaches(role, a.requiredRole)
        ? `Needs the ${a.requiredRole} role. You are ${role} in this workspace.`
        : undefined;
    rows.push({
      key: `action:${a.id}`,
      title: a.title,
      where: !standalone && project ? `${project.name} — ${label}` : label,
      href: standalone
        ? destination.href
        : project
          ? `${projectPath(project.slug, destination.seg)}${destination.query ? `?${destination.query}` : ""}`
          : undefined,
      group: "Actions",
      risk: a.risk,
      blocked,
      search: `${a.title} ${a.id} ${a.category}`.toLowerCase(),
    });
  }
  return rows;
}

/** At most this many rows are rendered; the query is how you reach the rest. */
export const PALETTE_LIMIT = 40;

export function filterRows(rows: PaletteRow[], query: string): PaletteRow[] {
  const q = query.trim().toLowerCase();
  if (q) return rows.filter((r) => r.search.includes(q)).slice(0, PALETTE_LIMIT);
  // With no query, screens alone would fill the list (every project adds a
  // dozen) and hide every action. Give each group half, and let one group use
  // what the other does not need.
  const screens = rows.filter((r) => r.group === "Screens");
  const actions = rows.filter((r) => r.group === "Actions");
  const half = Math.ceil(PALETTE_LIMIT / 2);
  const actionCount = Math.min(actions.length, Math.max(half, PALETTE_LIMIT - screens.length));
  const screenCount = Math.min(screens.length, PALETTE_LIMIT - actionCount);
  return [...screens.slice(0, screenCount), ...actions.slice(0, actionCount)];
}

/** Window event that opens the palette from anywhere (the avatar menu, a page). */
const OPEN_EVENT = "zenith:command-palette";

/** Open the command palette, wherever it is mounted. */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/**
 * The palette itself, plus — unless `showTrigger` is false — a Search button
 * that opens it. ⌘K / Ctrl-K and `openCommandPalette()` open it either way.
 */
export function CommandPalette({ catalog, showTrigger = true }: { catalog: ActionEntry[]; showTrigger?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [mac, setMac] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const { boot } = useShell();
  const listId = useId();
  const titleId = useId();

  const close = useCallback(() => setOpen(false), []);
  const { ref, present, shown } = useModal(open, close);

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.userAgent));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      setOpen((o) => !o);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setAt(0);
  }, [open]);

  /** The project you are looking at goes first, so actions land where you are. */
  const projects = useMemo(() => {
    const all = boot?.projects ?? [];
    const slug = projectSlugOf(pathname);
    const at = all.findIndex((p) => p.slug === slug);
    return at > 0 ? [all[at], ...all.filter((_, i) => i !== at)] : all;
  }, [boot?.projects, pathname]);

  const rows = useMemo(
    () => paletteRows(catalog, projects, boot?.role ?? null),
    [catalog, projects, boot?.role]
  );
  const results = useMemo(() => filterRows(rows, query), [rows, query]);
  const active = results[Math.min(at, results.length - 1)];

  const go = (row: PaletteRow | undefined) => {
    if (!row?.href || row.blocked) return;
    setOpen(false);
    router.push(row.href);
  };

  const hint = mac ? "⌘" : "Ctrl";

  return (
    <>
      {showTrigger && <button
        type="button"
        aria-label="Search screens and actions"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Search screens and actions (${hint}+K)`}
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-2 rounded-ctl border border-control-line bg-bg2 px-2.5 text-[13px] text-ink-mute transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] hover:border-line-strong hover:text-ink"
      >
        <Search className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Search</span>
        <span className="hidden sm:inline-flex"><Kbd>{mac ? "⌘K" : "Ctrl K"}</Kbd></span>
      </button>}

      {present &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[12vh]">
            <div
              onClick={close}
              aria-hidden="true"
              className={cx(
                "absolute inset-0 bg-bg0/70 transition-opacity duration-200 [transition-timing-function:var(--ease-swift)]",
                shown ? "opacity-100" : "opacity-0"
              )}
            />
            <div
              ref={ref}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              tabIndex={-1}
              className={cx(
                "relative flex max-h-[70vh] w-full max-w-[560px] flex-col overflow-hidden rounded-card border border-line bg-bg3 shadow-overlay outline-none",
                "transition-[opacity,transform] duration-200 [transition-timing-function:var(--ease-swift)]",
                shown
                  ? "translate-y-0 scale-100 opacity-100"
                  : "translate-y-1 scale-[0.98] opacity-0"
              )}
            >
              <h2 id={titleId} className="sr-only">
                Go to a screen, or to the screen that owns an action
              </h2>
              <div className="flex items-center gap-2.5 border-b border-line px-3.5">
                <Search className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
                <input
                  value={query}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={active ? `${listId}-${active.key}` : undefined}
                  aria-autocomplete="list"
                  aria-label="Search screens and actions"
                  placeholder="Search screens and actions…"
                  spellCheck={false}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setAt(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setAt((i) => Math.min(i + 1, results.length - 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setAt((i) => Math.max(i - 1, 0));
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      go(active);
                    }
                  }}
                  className="h-11 min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-faint"
                />
                <Kbd>esc</Kbd>
              </div>

              <ul
                id={listId}
                role="listbox"
                aria-label="Results"
                className="min-h-0 flex-1 overflow-y-auto py-1"
              >
                {results.length === 0 && (
                  <li className="px-3.5 py-6 text-center text-[12.5px] text-ink-faint">
                    Nothing matches “{query}”. Try a screen name, an action title, or an action id.
                  </li>
                )}
                {results.map((r, i) => (
                  <li
                    key={r.key}
                    id={`${listId}-${r.key}`}
                    role="option"
                    aria-selected={r === active}
                    aria-disabled={r.blocked ? true : undefined}
                    title={r.blocked}
                    onMouseEnter={() => setAt(i)}
                    onClick={() => go(r)}
                    className={cx(
                      "mx-1 flex items-center gap-3 rounded-ctl px-2.5 py-2",
                      r === active && "bg-inset",
                      r.blocked ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-ink">{r.title}</span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-ink-faint">
                        {r.blocked ?? `Opens ${r.where}`}
                      </span>
                    </span>
                    {r.risk && <RiskBadge level={r.risk} />}
                    <span className="shrink-0 text-[10.5px] tracking-[0.02em] text-ink-faint uppercase">
                      {r.group}
                    </span>
                  </li>
                ))}
              </ul>

              <footer className="flex items-center gap-3 border-t border-line px-3.5 py-2 text-[11.5px] text-ink-faint">
                <span className="inline-flex items-center gap-1">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd> move
                </span>
                <span className="inline-flex items-center gap-1">
                  <Kbd>↵</Kbd> open
                </span>
                <span className="ml-auto inline-flex items-center gap-1">
                  <Kbd>{hint}</Kbd>
                  <Kbd>K</Kbd>
                </span>
              </footer>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

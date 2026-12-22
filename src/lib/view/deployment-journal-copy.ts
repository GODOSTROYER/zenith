import type { DeploymentLogSnapshot } from "./deployment-log-journal";
import { recordedInstant } from "./overview-attempt-evidence";

export interface JournalUtcTime { iso: string; date: string; clock: string; full: string }
const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
/** Deliberately independent of browser timezone, locale defaults, hover, and the time opened.
 * A timestamp with no offset/real calendar date cannot be displayed as evidence. */
export function journalUtcTime(value: unknown): JournalUtcTime | undefined {
  const ms = recordedInstant(value);
  if (ms === undefined) return;
  const iso = new Date(ms).toISOString();
  if (!/^\d{4}-/.test(iso)) return;
  const date = `${iso.slice(8,10)} ${months[Number(iso.slice(5,7))-1]} ${iso.slice(0,4)}`;
  const clock = iso.slice(11,19);
  return { iso, date, clock, full: `${date}, ${clock} UTC` };
}

export function journalLoadedCount(loaded: number, matched?: number): string {
  if (!Number.isSafeInteger(loaded) || loaded < 0 || (matched !== undefined &&
    (!Number.isSafeInteger(matched) || matched < 0 || matched > loaded))) return "Entry count unavailable";
  const total = `${loaded} loaded ${loaded === 1 ? "entry" : "entries"}`;
  if (matched === undefined) return total;
  if (matched === loaded) return loaded === 0 ? "No entries loaded to match" : loaded === 1 ? "The loaded entry matches" : `All ${total} match`;
  return `${matched} of ${total} ${matched === 1 ? "matches" : "match"}`;
}

type SnapshotCopyInput = Pick<DeploymentLogSnapshot, "view" | "origin" | "runStatus" | "buildStep" | "limited"> & {
  partial?: boolean; checkedAt?: string;
};
export interface DeploymentJournalCopy {
  sourceLabel: string; scopeNote: string; limitsNote?: string;
  emptyTitle: string; emptyDetail?: string; checked?: JournalUtcTime;
}

const endStates = new Set(["succeeded","failed","rolled_back","cancelled"]);
const activeStates = new Set(["planning","awaiting_approval","applying","verifying","rolling_back"]);
type Empty = Pick<DeploymentJournalCopy, "emptyTitle" | "emptyDetail">;
function empty(s: SnapshotCopyInput): Empty {
  const bounded = s.limited === true || s.partial === true;
  const terminal = endStates.has(s.runStatus);
  if (s.view === "build") {
    if (s.buildStep === "skipped") return { emptyTitle:"Build skipped", emptyDetail:"Choose All events to check other steps." };
    if (s.buildStep == null) return { emptyTitle:"No recorded build step" };
    if (s.buildStep === "pending") return terminal ?
      { emptyTitle:"No build start recorded", emptyDetail:"The run ended with the build step still marked pending." } :
      { emptyTitle:"Build not started", emptyDetail:"The saved build step is pending." };
    if (bounded) return { emptyTitle:"No build notes in this window" };
    if (s.buildStep === "running") return { emptyTitle:"No build notes recorded", emptyDetail:terminal ?
      "The run ended with the build step still marked running." : "The latest recorded build status is running." };
    if (s.buildStep === "failed") return { emptyTitle:"No build notes recorded", emptyDetail:"The build step was marked failed." };
    if (s.buildStep === "done") return { emptyTitle:"No build notes recorded", emptyDetail:"The build step was marked complete." };
    return { emptyTitle:"No build notes loaded" };
  }
  if (bounded) return { emptyTitle:"No events in this window" };
  if (terminal) return { emptyTitle:"No recorded events", emptyDetail:"The attempt has ended." };
  if (activeStates.has(s.runStatus)) return { emptyTitle:"No events in this snapshot", emptyDetail:"Refresh the journal to check again." };
  return { emptyTitle:"No events loaded" };
}

/** What this one successful, exact-attempt journal read establishes. A bounded load is never
 * proof of the absence of older events, and a fresh clock isn't a provider health observation. */
export function deploymentJournalCopy(s: SnapshotCopyInput, now = Date.now()): DeploymentJournalCopy {
  const local = s.origin === "engine-journal";
  const checked = journalUtcTime(s.checkedAt);
  return {
    sourceLabel:local ? "Zenith local engine events" : s.origin === "workflow-journal" ? "Zenith workflow events" : "Zenith recorded events",
    scopeNote: (local ? "Local engine events may be simulated. " : "") + "Provider build output and application logs are not included.",
    ...(s.partial === true ? {limitsNote:"Some entries could not be included. Search covers loaded entries only."} :
      s.limited === true ? {limitsNote:"Earlier events may be outside this view. Search covers loaded entries only."} : {}),
    ...empty(s),
    ...(checked && Number.isFinite(now) && Date.parse(checked.iso) <= now+1000 ? {checked} : {}),
  };
}

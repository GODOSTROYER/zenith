/**
 * CodeBuild's log stream as whole lines, each with the exact place collection continues after it.
 *
 * CloudWatch gives a stream as events: a millisecond and some text. An event
 * can hold part of a line, one line or several, so lines are cut from the
 * running text and never from single events: a credential split between two
 * events is matched whole. A place in the stream is a millisecond plus the
 * characters already used among the events of that millisecond, which any
 * later read can find again without a provider token that expires.
 *
 * What a line may show can depend on the text before it: a private key that is
 * still open, or a credential the last event ended in. That state is part of
 * the place, so chunks and restarts do not change what is masked.
 */
import type { BuildLogPosition } from "@/lib/domain/types";
import { cleanLogText, KeyBlockMask, maskAcross, neutralizeControls } from "./log-text";
import { REDACTED } from "./redact";

export interface BuildEvent { timestamp: number; message: string }
export interface BuildLine { ts: string; line: string; src: BuildLogPosition }

/** The reader of the journal shows at most 2 KiB of a line. */
export const BUILD_LINE_MAX_BYTES = 2000;
/** An unfinished line this long is shown cut, and the rest of it skipped. */
const LINE_MAX_CHARS = 262_144;

export class BuildLogText {
  private at: number; private used: number;
  /** what the first event at `at` still has to skip */
  private readonly from: Pick<BuildLogPosition, "at" | "skip">;
  private text = ""; private textAt = 0; private open = false; private drop: boolean;
  private ends: boolean; private lead: boolean;
  private readonly key: KeyBlockMask;
  private last: BuildLogPosition;
  private out: BuildLine[] = [];

  constructor(start: BuildLogPosition) {
    this.last = { ...start };
    this.from = { at: start.at, skip: start.skip };
    this.at = start.at; this.used = 0;
    this.drop = start.drop ?? false;
    this.ends = start.ends ?? false;
    this.lead = start.lead ?? false;
    this.key = new KeyBlockMask(start.mask);
  }

  /** Where collection stands after the last finished line. */
  get position(): BuildLogPosition { return this.last; }

  private finish(at: number, used: number, drop = false): void {
    const text = this.text;
    this.text = "";
    const next: BuildLogPosition = { ...this.last, at, skip: used };
    // Skipped text is still followed: a key can begin in it.
    const masked = this.key.apply(neutralizeControls(text)), line = this.drop ? "" : cleanLogText(masked, BUILD_LINE_MAX_BYTES).trimEnd();
    this.drop = drop;
    next.mask = this.key.state;
    if (drop) next.drop = true; else delete next.drop;
    if (this.ends) next.ends = true;
    if (this.lead) next.lead = true; else delete next.lead;
    if (line.trim()) {
      next.rows += 1; next.bytes += Buffer.byteLength(line);
      this.out.push({ ts: new Date(this.textAt).toISOString(), line, src: next });
    }
    this.last = next;
  }

  /**
   * Feed one page. `separate`: this stream has never marked a line end, so each event is a line. In a stream that
   * does, a page without one is the middle of a line, and is held until the line is whole.
   */
  push(events: readonly BuildEvent[]): void {
    this.ends ||= events.some((e) => e.message.includes("\n"));
    const separate = events.length > 1 && !this.ends;
    for (const { timestamp, message } of events) {
      if (timestamp < this.at) continue;
      if (timestamp > this.at) { this.at = timestamp; this.used = 0; }
      const base = this.used;
      this.used += message.length;
      const skip = timestamp === this.from.at ? Math.min(message.length, Math.max(0, this.from.skip - base)) : 0;
      let rest = message.slice(skip);
      if (!rest) continue;
      if (separate && this.open && this.text) {
        const [before, following] = maskAcross(this.text, rest);
        this.lead ||= following !== rest;
        this.text = before;
        // The place is where this event starts; masking changed the text, not the stream.
        this.finish(timestamp, base + skip);
      }
      if (this.lead && !this.text) {
        // All of this event may belong to the credential; then the next one still starts inside it.
        this.lead = !/\s/.test(rest);
        rest = rest.replace(/^\S+/, REDACTED);
      }
      for (;;) {
        const nl = rest.indexOf("\n");
        if (!this.text) this.textAt = timestamp;
        if (nl < 0) break;
        this.text += rest.slice(0, nl);
        rest = rest.slice(nl + 1);
        // Counted from the end: masking may have changed the start.
        this.finish(timestamp, this.used - rest.length);
      }
      this.open = rest !== "";
      if (this.open) this.text += rest;
      if (this.text.length > LINE_MAX_CHARS || (this.drop && this.text.length > 0)) this.finish(timestamp, this.used, true);
    }
  }

  /** Lines finished since the last call. With `final`, an unfinished last line counts as finished. */
  take(final = false): BuildLine[] {
    if (final && this.text) this.finish(this.at, this.used);
    const out = this.out;
    this.out = [];
    return out;
  }
}

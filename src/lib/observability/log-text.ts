/**
 * Provider log text on its way to a person's screen or into the journal.
 *
 * Order matters. Terminal sequences go first, because an escape in the middle
 * of a token would hide it from the patterns; credential patterns run on the
 * whole text; only then is it cut to size, so a cut never leaves half a secret.
 *
 * Both of Zenith's redactors run. They know overlapping sets of shapes and key
 * names, and neither knows every secret: this lowers the chance that something
 * an application printed is shown again, it does not remove it.
 *
 * Text only. Nothing here produces markup or links, and callers must render
 * the result as text.
 */
import { redactText as redactCredentialShapes } from "@/lib/machines/redact";
import { REDACTED, redactText as redactSignalText, truncateUtf8 } from "./redact";

export const LOG_LINE_MAX_BYTES = 2048;
/** Longest raw event worth matching patterns against; the rest is dropped, and said so. */
const MAX_INPUT_CHARS = 262_144;
/** How much text either side of a boundary is examined for a token that crosses it. */
const BOUNDARY_CHARS = 4096;

/* CSI (colours, cursor), OSC (titles, OSC 8 hyperlinks), DCS/PM/APC strings, then any other two-byte escape. */
// eslint-disable-next-line no-control-regex
const TERMINAL = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b[\]PX^_][^\u0007\u001b]{0,4096}(?:\u0007|\u001b\\)?|\u009b[0-?]*[ -/]*[@-~]|\u001b[ -~]?/g;
/** Controls except tab and newline, bidirectional overrides, zero-width characters and line separators. */
const HIDDEN = /[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu;

/** Remove terminal sequences and make every other invisible or reordering character visible as `\u{…}`. */
export function neutralizeControls(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(TERMINAL, "").replace(HIDDEN, (c) =>
    c === "\n" || c === "\t" ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

/** One line of PEM or similar key material: long, base64 alphabet, and not a hex digest. */
const KEY_BODY = /^[ \t]*(?=[A-Za-z0-9+/]*[G-Zg-z+/])[A-Za-z0-9+/]{60,76}={0,2}[ \t]*$/gm;

export function redactLogText(text: string): string {
  return redactSignalText(redactCredentialShapes(text).text).text.replace(KEY_BODY, "[REDACTED possible key material]");
}

/** Neutralise, redact, then bound one complete piece of log text. */
export function cleanLogText(raw: string, maxBytes = LOG_LINE_MAX_BYTES): string {
  const long = raw.length > MAX_INPUT_CHARS;
  const text = redactLogText(neutralizeControls(long ? raw.slice(0, MAX_INPUT_CHARS) : raw));
  return truncateUtf8(long ? `${text}…` : text, maxBytes).text;
}

/** What is left visible once the masks are taken out. */
const visible = (redacted: string): number => redacted.replace(/\[REDACTED[^\]]*\]|\*{4,}/g, "").length;

/**
 * Join log events that a transport cut in two, so a credential split across
 * the cut is matched whole. `open(event)` says whether an event can continue
 * in the next one. A long run of joined events is cut at `BOUNDARY_CHARS * 16`
 * and the pieces on both sides of that cut lose the token that touches it.
 */
export function joinSplitEvents<T extends { message: string }>(events: readonly T[], open: (event: T) => boolean): T[] {
  const out: T[] = [];
  let previousOpen = false;
  for (const event of events) {
    const last = out.at(-1);
    if (last && previousOpen) {
      if (last.message.length + event.message.length <= BOUNDARY_CHARS * 16) out[out.length - 1] = { ...last, message: last.message + event.message };
      else {
        const [a, b] = maskAcross(last.message, event.message);
        out[out.length - 1] = { ...last, message: a };
        out.push({ ...event, message: b });
      }
    } else out.push(event);
    previousOpen = open(event);
  }
  return out;
}

/** Mask the token touching the boundary when the two halves together match more than they do apart. */
export function maskAcross(a: string, b: string): [string, string] {
  const tail = a.slice(-BOUNDARY_CHARS), head = b.slice(0, BOUNDARY_CHARS);
  if (visible(redactLogText(tail + head)) >= visible(redactLogText(tail)) + visible(redactLogText(head))) return [a, b];
  return [a.replace(/\S+$/, REDACTED), b.replace(/^\S+/, REDACTED)];
}

const PEM_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const PEM_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
/** A key block with no end is masked for this many lines, then given up on. */
const PEM_MAX_LINES = 200;

/**
 * Masks a private-key block printed one line per event. State is a number so a
 * collector can store it with its cursor and carry on after a restart.
 */
export class KeyBlockMask {
  constructor(private remaining = 0) {}
  get state(): number { return this.remaining; }
  apply(line: string): string {
    if (this.remaining > 0) {
      const end = PEM_END.exec(line);
      this.remaining = end ? 0 : this.remaining - 1;
      return end ? `[REDACTED PRIVATE KEY]${line.slice(end.index + end[0].length)}` : "[REDACTED PRIVATE KEY]";
    }
    const begin = PEM_BEGIN.exec(line);
    if (!begin || PEM_END.test(line.slice(begin.index))) return line;
    this.remaining = PEM_MAX_LINES;
    return `${line.slice(0, begin.index)}[REDACTED PRIVATE KEY]`;
  }
}

import { isManifestConfigKey } from "./service-config-comparison";

/** Local text is discarded. No raw lines, filenames or values are returned, even on a parsing error. */
export interface EnvFilePreview { keys: string[]; unrecognised: number; duplicates: number }

type Quoting = "'" | '"' | "`";
function unclosed(text: string, quote: Quoting): boolean {
  let escaped = false;
  for (const ch of text) {
    if (!escaped && ch === quote) return false;
    if (!escaped && ch === "\\") { escaped = true; continue; }
    escaped = false;
  }
  return true;
}

export function previewEnvKeys(text: string): EnvFilePreview {
  const keys = new Set<string>();
  let unrecognised = 0, duplicates = 0, quote: Quoting | undefined, continued = false;
  for (const line of text.split(/\r?\n/)) {
    if (quote) { if (!unclosed(line, quote)) quote = undefined; continue; }
    if (continued) { continued = /\\\s*$/.test(line); continue; }
    const entry = line.trim();
    if (!entry || entry.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*/.exec(entry);
    // Even when the left-hand name is malformed, never interpret a quoted multiline
    // value as more assignments. Skip its body without saving or echoing any of it.
    const equal = entry.indexOf("=");
    if (!match && equal < 0) { unrecognised++; continue; }
    const key = match?.[1];
    const remainder = match ? entry.slice(match[0].length) : entry.slice(equal + 1).trimStart(), first = remainder[0];
    if ((first === "'" || first === '"' || first === "`") && unclosed(remainder.slice(1), first)) quote = first;
    else if (!first || (first !== "'" && first !== '"' && first !== "`")) continued = /\\\s*$/.test(remainder);
    if (!isManifestConfigKey(key)) { unrecognised++; continue; }
    if (keys.has(key)) duplicates++;
    keys.add(key);
  }
  return { keys: [...keys], unrecognised, duplicates };
}

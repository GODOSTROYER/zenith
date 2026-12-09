import * as Clipboard from "expo-clipboard";
import { Check, Copy } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import { IconButton, Text, useToast, type Tone } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { plural } from "@/lib/format";
import { useTheme } from "@/theme";

type Language = "json" | "yaml" | "hcl" | "text";
type Kind = "plain" | "key" | "string" | "number" | "punct" | "comment";
interface Token {
  text: string;
  kind: Kind;
}

/**
 * Ink hierarchy plus one accent — not a rainbow. Keys lead in ink, the strings
 * they point at recede, structure and comments fade, and only literal values
 * (numbers, true/false/null) take the cool `info` tone.
 */
const KIND_TONE: Record<Kind, Tone> = { plain: "ink", key: "ink", string: "mute", number: "info", punct: "faint", comment: "faint" };

const LANGUAGE_LABEL: Record<Language, string> = { json: "JSON", yaml: "YAML", hcl: "HCL", text: "Text" };

/** Past this, colouring is skipped: the block is still readable and stays cheap to render. */
const COLOUR_LIMIT = 80_000;

function push(out: Token[], text: string, kind: Kind) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) last.text += text;
  else out.push({ text, kind });
}

const JSON_RE = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b|([{}[\],:])/g;
const HCL_RE = /(#.*$|\/\/.*$)|("(?:[^"\\]|\\.)*")|(-?\b\d+(?:\.\d+)?\b)|\b(true|false|null)\b|([{}[\]=(),])/g;
const YAML_KEY_RE = /^(\s*(?:-\s+)*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s#:"'&*!|>{[\-][^:#]*?)(\s*:)(?=\s|$)/;
const YAML_DASH_RE = /^(\s*(?:-\s+)+|\s*-$)/;
const NUMBER_RE = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const LITERAL_RE = /^(?:true|false|null|~)$/i;

function jsonLine(line: string, out: Token[]) {
  let at = 0;
  JSON_RE.lastIndex = 0;
  for (let m = JSON_RE.exec(line); m; m = JSON_RE.exec(line)) {
    push(out, line.slice(at, m.index), "plain");
    if (m[1] !== undefined) {
      push(out, m[1], m[2] !== undefined ? "key" : "string");
      if (m[2] !== undefined) push(out, m[2], "punct");
    } else if (m[3] !== undefined || m[4] !== undefined) push(out, m[0], "number");
    else push(out, m[0], "punct");
    at = m.index + m[0].length;
  }
  push(out, line.slice(at), "plain");
}

function hclLine(line: string, out: Token[]) {
  let at = 0;
  HCL_RE.lastIndex = 0;
  for (let m = HCL_RE.exec(line); m; m = HCL_RE.exec(line)) {
    push(out, line.slice(at, m.index), "plain");
    push(out, m[0], m[1] !== undefined ? "comment" : m[2] !== undefined ? "string" : m[3] !== undefined || m[4] !== undefined ? "number" : "punct");
    at = m.index + m[0].length;
  }
  push(out, line.slice(at), "plain");
}

/** Index of a YAML comment's `#` (at the start, or after whitespace, outside quotes), or -1. */
function yamlCommentAt(text: string): number {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#" && (i === 0 || /\s/.test(text[i - 1] ?? ""))) return i;
  }
  return -1;
}

function yamlLine(line: string, out: Token[]) {
  let rest = line;
  const key = YAML_KEY_RE.exec(line);
  if (key) {
    push(out, key[1] ?? "", "punct");
    push(out, key[2] ?? "", "key");
    push(out, key[3] ?? "", "punct");
    rest = line.slice(key[0].length);
  } else {
    const dash = YAML_DASH_RE.exec(line);
    if (dash) {
      push(out, dash[0], "punct");
      rest = line.slice(dash[0].length);
    }
  }
  const hash = yamlCommentAt(rest);
  const value = hash === -1 ? rest : rest.slice(0, hash);
  const scalar = value.trim();
  if (scalar) {
    const lead = value.length - value.trimStart().length;
    push(out, value.slice(0, lead), "plain");
    push(out, scalar, NUMBER_RE.test(scalar) || LITERAL_RE.test(scalar) ? "number" : /^(?:[|>][+-]?|---|\.\.\.)$/.test(scalar) ? "punct" : "string");
    push(out, value.slice(lead + scalar.length), "plain");
  } else push(out, value, "plain");
  if (hash !== -1) push(out, rest.slice(hash), "comment");
}

function tokenize(lines: string[], language: Language): Token[] {
  const scan = language === "json" ? jsonLine : language === "yaml" ? yamlLine : language === "hcl" ? hclLine : undefined;
  if (!scan) return [{ text: lines.join("\n"), kind: "plain" }];
  const out: Token[] = [];
  lines.forEach((line, index) => {
    if (index > 0) push(out, "\n", "plain");
    scan(line, out);
  });
  return out;
}

/**
 * Read-only source — manifest JSON/YAML, Terraform. Lines never wrap: the code
 * scrolls sideways while the line numbers stay put. Selectable across lines.
 * `maxHeight` bounds it (it then scrolls vertically too); `copyable` adds a
 * header with a copy button.
 */
export function CodeBlock({
  code,
  language = "text",
  maxHeight,
  copyable = false,
  lineNumbers = true,
  title,
}: {
  code: string;
  language?: Language;
  maxHeight?: number;
  copyable?: boolean;
  /** ghost-tone line numbers in a fixed gutter (default true) */
  lineNumbers?: boolean;
  /** header label, e.g. a file name; defaults to the language when `copyable` */
  title?: string;
}) {
  const t = useTheme();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);

  const lines = useMemo(() => code.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n"), [code]);
  const tokens = useMemo(() => tokenize(lines, code.length > COLOUR_LIMIT ? "text" : language), [lines, language, code.length]);
  const numbers = useMemo(() => lines.map((_, index) => index + 1).join("\n"), [lines]);

  const copy = async () => {
    haptic.tap();
    try {
      await Clipboard.setStringAsync(code);
      setCopied(true);
      clearTimeout(reset.current);
      reset.current = setTimeout(() => setCopied(false), 1600);
      toast.show({ title: "Copied", body: plural(lines.length, "line"), tone: "ok" });
    } catch {
      toast.show({ title: "Could not copy", body: "Press and hold the code to select it, then copy.", tone: "warn" });
    }
  };

  const source = (
    <View style={{ flexDirection: "row" }}>
      {lineNumbers ? (
        <Text
          variant="monoSmall"
          tone="ghost"
          align="right"
          tabular
          selectable={false}
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{ paddingVertical: t.space.md, paddingLeft: t.space.md, paddingRight: t.space.sm, minWidth: t.space.xxl, userSelect: "none" }}>
          {numbers}
        </Text>
      ) : null}
      <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: t.space.md, paddingRight: t.space.lg, paddingLeft: lineNumbers ? t.space.xs : t.space.md }}>
        <Text variant="monoSmall" selectable>
          {tokens.map((token, index) =>
            token.kind === "plain" ? (
              token.text
            ) : (
              <Text key={index} variant="monoSmall" tone={KIND_TONE[token.kind]}>
                {token.text}
              </Text>
            ),
          )}
        </Text>
      </ScrollView>
    </View>
  );

  const heading = title ?? (copyable ? LANGUAGE_LABEL[language] : undefined);

  return (
    <View style={{ backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous", overflow: "hidden" }}>
      {heading !== undefined || copyable ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, minHeight: 40, paddingLeft: t.space.md, paddingRight: t.space.xs, borderBottomWidth: 1, borderBottomColor: t.c.rule }}>
          <Text variant={title ? "monoSmall" : "label"} tone="faint" numberOfLines={1} style={{ flexShrink: 1 }}>
            {heading}
          </Text>
          <Text variant="meta" tone="ghost" tabular numberOfLines={1}>
            {plural(lines.length, "line")}
          </Text>
          <View style={{ flex: 1 }} />
          {copyable ? <IconButton icon={copied ? Check : Copy} label={copied ? "Copied" : "Copy code"} tone={copied ? "ok" : "mute"} size={16} onPress={copy} /> : null}
        </View>
      ) : null}
      {maxHeight === undefined ? (
        source
      ) : (
        <ScrollView nestedScrollEnabled style={{ maxHeight }}>
          {source}
        </ScrollView>
      )}
    </View>
  );
}

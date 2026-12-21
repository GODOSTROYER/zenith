/**
 * Dockerfile and Procfile readers.
 *
 * The Dockerfile importer (`@/lib/importers`) is reused for the two things it
 * already answers well — the EXPOSEd port and the ENV pairs (with secret-named
 * keys already reduced to references, so a value is never seen). Everything the
 * importer does not surface — base images, CMD/ENTRYPOINT, HEALTHCHECK, line
 * numbers for evidence — is read here. Instructions are only READ: nothing in
 * a Dockerfile is run, and `RUN` lines are not interpreted at all.
 */
import { importDockerfile } from "@/lib/importers";
import { addEnv, addRuntime, ev } from "./record";
import type { Ctx, DockerfileFacts, ProcfileEntry, RootFacts } from "./model";
import { lines, MAX_PARSE_BYTES, portFromCommand, sanitizeInline } from "./text";
import type { Language } from "./types";

/* -------------------------------- instructions ---------------------------- */

interface Instruction {
  keyword: string;
  rest: string;
  line: number;
}

/** Join `\` continuations; drop comments and blanks. */
function instructions(content: string): Instruction[] {
  const out: Instruction[] = [];
  let pending: { text: string; line: number } | undefined;
  for (const { n, text } of lines(content)) {
    const t = text.trim();
    if (t.startsWith("#") || (t === "" && !pending)) continue;
    const cont = t.endsWith("\\") && !t.endsWith("\\\\");
    const piece = cont ? t.slice(0, -1).trimEnd() : t;
    if (pending) {
      pending.text += ` ${piece}`;
      if (!cont) {
        out.push(toInstruction(pending.text, pending.line));
        pending = undefined;
      }
    } else if (cont) pending = { text: piece, line: n };
    else out.push(toInstruction(piece, n));
  }
  if (pending) out.push(toInstruction(pending.text, pending.line));
  return out.filter((i) => i.keyword !== "");
}

function toInstruction(text: string, line: number): Instruction {
  const m = /^([A-Za-z]{2,12})(?:\s{1,10}(.{0,1500}))?$/.exec(text);
  return m ? { keyword: m[1].toUpperCase(), rest: (m[2] ?? "").trim(), line } : { keyword: "", rest: "", line };
}

/** `["node","server.js"]` → `node server.js`; shell form is returned as written. */
function commandText(rest: string): string {
  if (rest.startsWith("[")) {
    if (rest.length <= MAX_PARSE_BYTES) {
      try {
        const parsed: unknown = JSON.parse(rest);
        if (Array.isArray(parsed) && parsed.every((p) => typeof p === "string") && parsed.length <= 60) return sanitizeInline(parsed.join(" "), 300);
      } catch {
        /* fall through to the raw text */
      }
    }
  }
  return sanitizeInline(rest, 300);
}

const URL_PATH = /https?:\/\/[^/\s"']{1,100}(\/[^\s"'|&;)]{0,100})?/;
const LOCAL_PATH = /(?:localhost|127\.0\.0\.1)(?::\d{2,5})?(\/[^\s"'|&;)]{0,100})/;

/** Language a base image implies, with the version from its tag. */
const IMAGE_LANG: [RegExp, Language][] = [
  [/^(?:library\/)?node$|\/node$/, "node"],
  [/^(?:library\/)?python$|\/python$/, "python"],
  [/^(?:library\/)?golang$|\/golang$|^(?:library\/)?go$/, "go"],
  [/^(?:library\/)?ruby$|\/ruby$/, "ruby"],
  [/^(?:library\/)?(?:openjdk|eclipse-temurin|amazoncorretto|maven|gradle)$|\/(?:openjdk|temurin|corretto|maven|gradle)$/, "java"],
  [/^(?:library\/)?rust$|\/rust$/, "rust"],
  [/^(?:library\/)?php$|\/php$/, "php"],
];

/**
 * Well-known debugger/inspector ports (Node inspector 9229/9230, legacy node debug 5858,
 * JDWP 5005, Chrome remote debugging 9222). Exposed for development; never the app port
 * when an application port is also exposed.
 */
export const DEBUG_PORTS: ReadonlySet<number> = new Set([9229, 9230, 5005, 5858, 9222]);

const VAR_REF = /\$\{([A-Za-z_][A-Za-z0-9_]{0,99})(?::?[-=]([^}\n]{0,100}))?\}|\$([A-Za-z_][A-Za-z0-9_]{0,99})/g;

/** Substitute `$VAR`, `${VAR}` and `${VAR:-default}` from ARG/ENV values seen so far; undefined when any reference is unknown. */
function substitute(text: string, vars: Map<string, string>): string | undefined {
  let ok = true;
  const out = text.replace(VAR_REF, (_m, braced: string | undefined, def: string | undefined, bare: string | undefined) => {
    const v = vars.get((braced ?? bare)!) ?? def;
    if (v === undefined) ok = false;
    return v ?? "";
  });
  return ok ? out : undefined;
}

const unquoteValue = (v: string): string => (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) ? v.slice(1, -1) : v);

/** `ARG A=1` / `ENV A=1 B=2` / legacy `ENV A 1` → name/value pairs (an ARG with no default has none). */
function assignments(keyword: "ARG" | "ENV", rest: string): [string, string | undefined][] {
  const legacy = /^([A-Za-z_][A-Za-z0-9_]{0,99})\s{1,10}([^=\s].{0,500})$/.exec(rest);
  if (keyword === "ENV" && legacy && !legacy[1].includes("=")) return [[legacy[1], unquoteValue(legacy[2].trim())]];
  const out: [string, string | undefined][] = [];
  for (const m of rest.matchAll(/([A-Za-z_][A-Za-z0-9_]{0,99})(?:=("[^"\n]{0,500}"|'[^'\n]{0,500}'|\S{0,500}))?/g)) out.push([m[1], m[2] === undefined ? undefined : unquoteValue(m[2])]);
  return out;
}

export function readDockerfile(ctx: Ctx, f: RootFacts, path: string): void {
  const content = ctx.idx.get(path) ?? "";
  const ins = instructions(content);
  const facts: DockerfileFacts = {
    path,
    from: [],
    expose: [],
    hasHealthcheck: false,
    envDefaults: new Map(),
    envSecretNames: new Set(),
    unpinnedBase: false,
  };
  const stages = new Set<string>();
  /** ARG defaults and ENV values in scope, for resolving `EXPOSE $PORT` and `ENV PORT=$PORT`. */
  let vars = new Map<string, string>();
  const resolvedEnv = new Map<string, string | undefined>();
  for (const i of ins) {
    switch (i.keyword) {
      case "ARG":
      case "ENV":
        for (const [name, raw] of assignments(i.keyword, i.rest)) {
          const value = raw === undefined ? undefined : substitute(raw, vars);
          if (value !== undefined) vars.set(name, value);
          else if (i.keyword === "ENV") vars.delete(name);
          if (i.keyword === "ENV") resolvedEnv.set(name, value);
        }
        break;
      case "FROM": {
        vars = new Map(); // ARG and ENV values are per build stage
        const tokens = i.rest.split(/\s{1,10}/).filter((t) => t !== "" && !t.startsWith("--"));
        const ref = tokens[0];
        if (!ref) break;
        const asName = tokens[1]?.toUpperCase() === "AS" ? tokens[2] : undefined;
        const digest = ref.includes("@");
        const noDigest = ref.split("@")[0];
        const colon = noDigest.lastIndexOf(":");
        const slash = noDigest.lastIndexOf("/");
        const image = colon > slash ? noDigest.slice(0, colon) : noDigest;
        const tag = colon > slash ? noDigest.slice(colon + 1) : undefined;
        facts.from.push({ image: sanitizeInline(image, 120), ...(tag ? { tag: sanitizeInline(tag, 60) } : {}), line: i.line });
        facts.unpinnedBase = !digest && image !== "scratch" && !stages.has(image) && (tag === undefined || tag === "latest");
        if (asName) stages.add(asName);
        break;
      }
      case "EXPOSE":
        for (const raw of i.rest.split(/\s{1,10}/)) {
          const tok = raw.includes("$") ? (substitute(raw, vars) ?? raw) : raw;
          const p = /^(\d{1,5})(?:\/(?:tcp|udp))?$/.exec(tok);
          if (p && Number(p[1]) >= 1 && Number(p[1]) <= 65535) facts.expose.push({ port: Number(p[1]), line: i.line });
        }
        break;
      case "CMD":
        facts.cmd = { text: commandText(i.rest), line: i.line };
        break;
      case "ENTRYPOINT":
        facts.entrypoint = { text: commandText(i.rest), line: i.line };
        break;
      case "HEALTHCHECK": {
        if (/^NONE\b/i.test(i.rest)) break;
        facts.hasHealthcheck = true;
        const u = URL_PATH.exec(i.rest);
        const l = LOCAL_PATH.exec(i.rest);
        const p = u ? (u[1] ?? "/") : l?.[1];
        if (p) facts.healthPath = { path: p, line: i.line };
        break;
      }
    }
  }
  f.dockerfile = facts;
  const launch = portFromCommand(`${facts.entrypoint?.text ?? ""} ${facts.cmd?.text ?? ""}`);
  if (launch !== undefined) f.ports.push({ port: launch, rank: 6, source: "Dockerfile command flag", evidence: ev(path, "dockerfile:CMD", (facts.cmd ?? facts.entrypoint)?.line) });

  // Runtimes from base images: the first stage that names a known language wins per language.
  for (const from of facts.from) {
    const name = from.image.toLowerCase();
    const hit = IMAGE_LANG.find(([re]) => re.test(name));
    if (!hit) continue;
    const version = from.tag ? /^v?(\d{1,3}(?:\.\d{1,3}){0,2})/.exec(from.tag)?.[1] : undefined;
    addRuntime(ctx, f.root.dir, hit[1], version, version ? "high" : "medium", ev(path, "dockerfile:FROM", from.line));
  }

  // The importer answers port + env. It throws when there is no FROM.
  try {
    // the importer reads line by line; hand it the instructions with backslash continuations already joined
    const imported = importDockerfile(ins.map((i) => `${i.keyword} ${i.rest}`).join("\n"), "app");
    const service = imported.manifest.services[0];
    const primary = primaryExpose(facts.expose);
    if (primary) f.ports.push({ port: primary.port, rank: 5, source: "Dockerfile EXPOSE", evidence: ev(path, "dockerfile:EXPOSE", primary.line) });
    for (const e of service?.env ?? []) {
      const line = ins.find((i) => i.keyword === "ENV" && i.rest.includes(e.key))?.line;
      // `ENV PORT $PORT` after `ARG PORT=3000` is 3000, not the literal text "$PORT"
      const value = e.value !== undefined && e.value.includes("$") ? resolvedEnv.get(e.key) : e.value;
      if (e.secretRef !== undefined) facts.envSecretNames.add(e.key);
      else if (value !== undefined) facts.envDefaults.set(e.key, value);
      addEnv(ctx, e.key, f.root.dir, "high", ev(path, "dockerfile:ENV", line), e.secretRef === undefined ? value : undefined);
      if (e.key === "PORT" && value !== undefined && /^\d{2,5}$/.test(value) && Number(value) <= 65535) f.ports.push({ port: Number(value), rank: 5, source: "Dockerfile ENV PORT", evidence: ev(path, "dockerfile:ENV", line) });
    }
  } catch {
    ctx.unknowns.add(`${path} has no FROM instruction, so it was not read as a Dockerfile.`);
  }
  if (facts.expose.length > 1) {
    const primary = primaryExpose(facts.expose)!;
    const debug = [...new Set(facts.expose.filter((e) => e.port !== primary.port && DEBUG_PORTS.has(e.port)).map((e) => e.port))];
    const which = primary === facts.expose[0] ? `the first (${primary.port})` : `${primary.port}`;
    ctx.risks.add(`${path} exposes ${facts.expose.length} ports; a Zenith service listens on one, so ${which} is used.${debug.length > 0 ? ` ${debug.join(", ")} ${debug.length === 1 ? "is a debugger port" : "are debugger ports"} and ${debug.length === 1 ? "was" : "were"} not considered.` : ""}`);
  }
  if (facts.unpinnedBase) ctx.risks.add(`${path}: the final base image is not pinned (no tag or "latest"), so builds are not reproducible.`);
  ctx.infrastructure.add(`dockerfile\u0000${path}`, { kind: "dockerfile", path }, "high", ev(path, "file:Dockerfile"));
  if (f.dockerfile.healthPath) f.healths.push({ path: f.dockerfile.healthPath.path, declared: true, evidence: ev(path, "dockerfile:HEALTHCHECK", f.dockerfile.healthPath.line) });
}

/** The application port among EXPOSEd ones: the first that is not a well-known debugger port. */
function primaryExpose(expose: DockerfileFacts["expose"]): DockerfileFacts["expose"][number] | undefined {
  return expose.find((e) => !DEBUG_PORTS.has(e.port)) ?? expose[0];
}

/* --------------------------------- Procfile -------------------------------- */

export function readProcfile(ctx: Ctx, f: RootFacts, path: string): void {
  const entries: ProcfileEntry[] = [];
  for (const { n, text } of lines(ctx.idx.get(path) ?? "")) {
    const m = /^([A-Za-z0-9_-]{1,40}):\s{1,10}(\S.{0,500})$/.exec(text.trim());
    if (m) entries.push({ type: m[1].toLowerCase(), command: sanitizeInline(m[2], 300), line: n });
  }
  if (entries.length === 0) return;
  f.procfile = { path, entries };
  ctx.infrastructure.add(`procfile\u0000${path}`, { kind: "procfile", path, detail: `${entries.length} process type${entries.length === 1 ? "" : "s"}` }, "high", ev(path, "file:Procfile"));
  for (const e of entries) {
    const port = e.type === "web" || e.type.startsWith("web") ? portFromCommand(e.command) : undefined;
    if (port !== undefined) f.ports.push({ port, rank: 6, source: "Procfile flag", evidence: ev(path, "procfile:port-flag", e.line) });
  }
}

export const isDockerfileName = (base: string): boolean => {
  const lower = base.toLowerCase();
  return lower === "dockerfile" || lower === "containerfile" || lower.startsWith("dockerfile.") || lower.endsWith(".dockerfile");
};

/** `Dockerfile.test`, `Dockerfile.playwright`, `e2e.Dockerfile`: images for a test run, never the deployment. */
const TEST_DOCKERFILE = /^(?:dockerfile\.(?:test|tests|testing|spec|ci|e2e|playwright|cypress|integration)|(?:test|tests|ci|e2e|playwright|cypress|integration)\.dockerfile)$/;
export const isTestDockerfileName = (base: string): boolean => TEST_DOCKERFILE.test(base.toLowerCase());

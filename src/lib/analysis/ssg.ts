/**
 * Static-site generators: Jekyll, Hugo, Astro, Eleventy, Docusaurus, MkDocs.
 *
 * A generator site is built once and served as files, so it is a `static`
 * service with a build command and an output directory, never a web server on
 * a port. Detection reads only file presence, dependency names and a few
 * config keys (`destination`, `publishDir`, `outDir`, `output`); nothing is run.
 */
import type { Ctx, RootFacts, StaticSiteFacts } from "./model";
import { ev } from "./record";
import { nodeInstall } from "./services";
import { joinPath } from "./text";
import type { Confidence, Evidence } from "./types";

const SAFE_DIR = /^[A-Za-z0-9._/-]{1,80}$/;

/** A relative output directory from a config value, or undefined when it is absent or unsafe. */
function outDir(text: string | undefined, re: RegExp): string | undefined {
  const m = text === undefined ? null : re.exec(text);
  const dir = m?.[1]?.replace(/^\.\//, "").replace(/\/$/, "");
  return dir && SAFE_DIR.test(dir) && !dir.split("/").includes("..") && !dir.startsWith("/") ? dir : undefined;
}

export function detectStaticSite(ctx: Ctx, f: RootFacts): StaticSiteFacts | undefined {
  const dir = f.root.dir;
  const at = (rel: string): string => joinPath(dir, rel);
  const has = (rel: string): boolean => f.fileSet.has(at(rel));
  const first = (...rels: string[]): string | undefined => rels.map(at).find((p) => f.fileSet.has(p));
  const hasDir = (rel: string): boolean => {
    const prefix = `${at(rel)}/`;
    for (const p of f.fileSet) if (p.startsWith(prefix)) return true;
    return false;
  };
  const dep = (k: string) => f.deps.get(k);
  const script = (name: string): boolean => f.pkg?.scripts.has(name) === true;
  const nodeBuild = (fallback: string): { installCommand: string; buildCommand: string } => {
    const { install, runner } = nodeInstall(f);
    return { installCommand: install, buildCommand: script("build") ? `${runner} build` : fallback };
  };
  const site = (name: string, confidence: Confidence, evidence: Evidence, plan: Omit<StaticSiteFacts, "name" | "confidence" | "evidence">): StaticSiteFacts => ({ name, confidence, evidence, ...plan });

  /* ---------------------------------- Jekyll ---------------------------------- */
  const jekyllConfig = first("_config.yml", "_config.yaml");
  const jekyllGem = dep("gem:jekyll") ?? dep("gem:github-pages");
  const jekyllDirs = ["_layouts", "_posts", "_includes"].filter(hasDir);
  if (jekyllConfig && (jekyllGem || jekyllDirs.length > 0)) {
    const gemfile = has("Gemfile");
    const destination = outDir(ctx.idx.get(jekyllConfig), /^destination\s{0,4}:\s{0,4}["']?([^"'\s#]{1,80})/m);
    return site("Jekyll", jekyllGem ? "high" : "medium", jekyllGem?.evidence ?? ev(jekyllConfig, "file:_config.yml"), {
      language: "ruby",
      ...(gemfile ? { installCommand: "bundle install" } : {}),
      buildCommand: gemfile ? "bundle exec jekyll build" : "jekyll build",
      outputDir: destination ?? "_site",
    });
  }

  /* ----------------------------------- Hugo ----------------------------------- */
  const hugoConfig = first("hugo.toml", "hugo.yaml", "hugo.yml", "hugo.json");
  const legacyConfig = hugoConfig ? undefined : first("config.toml", "config.yaml", "config.yml");
  const hugoDirs = ["content", "layouts", "themes", "archetypes"].filter(hasDir);
  const legacyIsHugo = legacyConfig !== undefined && /^\s{0,4}["']?baseur[li]["']?\s{0,4}[=:]/im.test(ctx.idx.get(legacyConfig) ?? "") && hugoDirs.length > 0;
  if (!f.pkg && (hugoConfig || legacyIsHugo)) {
    const config = (hugoConfig ?? legacyConfig)!;
    const publishDir = outDir(ctx.idx.get(config), /^\s{0,4}["']?publishDir["']?\s{0,4}[=:]\s{0,4}["']?([^"'\s#,]{1,80})/m);
    return site("Hugo", hugoConfig && hugoDirs.length > 0 ? "high" : "medium", ev(config, hugoConfig ? "file:hugo-config" : "hugo:baseURL"), {
      buildCommand: "hugo --minify",
      outputDir: publishDir ?? "public",
    });
  }

  /* ------------------------------ Node generators ----------------------------- */
  const astroConfig = first("astro.config.mjs", "astro.config.ts", "astro.config.js", "astro.config.mts", "astro.config.cjs");
  const astro = dep("npm:astro");
  if (astro || astroConfig) {
    const cfg = astroConfig ? ctx.idx.get(astroConfig) : undefined;
    // `output: "server"` with an adapter is a server-rendered app, not a static site
    if (cfg !== undefined && /\boutput\s{0,4}:\s{0,4}["'](?:server|hybrid)["']/.test(cfg)) return undefined;
    return site("Astro", astro ? "high" : "medium", astro?.evidence ?? ev(astroConfig!, "file:astro.config"), {
      language: "node",
      ...nodeBuild("npx astro build"),
      outputDir: outDir(cfg, /\boutDir\s{0,4}:\s{0,4}["']([^"'\n]{1,80})["']/) ?? "dist",
    });
  }
  const eleventyConfig = first(".eleventy.js", ".eleventy.cjs", "eleventy.config.js", "eleventy.config.cjs", "eleventy.config.mjs", "eleventy.config.ts");
  const eleventy = dep("npm:@11ty/eleventy");
  if (eleventy || eleventyConfig) {
    const cfg = eleventyConfig ? ctx.idx.get(eleventyConfig) : undefined;
    return site("Eleventy", eleventy ? "high" : "medium", eleventy?.evidence ?? ev(eleventyConfig!, "file:eleventy.config"), {
      language: "node",
      ...nodeBuild("npx @11ty/eleventy"),
      outputDir: outDir(cfg, /\boutput\s{0,4}:\s{0,4}["']([^"'\n]{1,80})["']/) ?? "_site",
    });
  }
  const docusaurus = dep("npm:@docusaurus/core");
  if (docusaurus) return site("Docusaurus", "high", docusaurus.evidence, { language: "node", ...nodeBuild("npx docusaurus build"), outputDir: "build" });

  /* ---------------------------------- MkDocs ---------------------------------- */
  const mkdocs = first("mkdocs.yml", "mkdocs.yaml");
  if (mkdocs && !f.pkg) {
    const siteDir = outDir(ctx.idx.get(mkdocs), /^site_dir\s{0,4}:\s{0,4}["']?([^"'\s#]{1,80})/m);
    return site("MkDocs", "high", ev(mkdocs, "file:mkdocs.yml"), { language: "python", installCommand: has("requirements.txt") ? "pip install -r requirements.txt" : "pip install mkdocs", buildCommand: "mkdocs build", outputDir: siteDir ?? "site" });
  }
  return undefined;
}

/** Detect and record a generator site for one root. */
export function readStaticSite(ctx: Ctx, f: RootFacts): void {
  const s = detectStaticSite(ctx, f);
  if (!s) return;
  f.staticSite = s;
  ctx.frameworks.add(`${s.name}\u0000${f.root.dir}`, { name: s.name, root: f.root.dir, role: "static" }, s.confidence, s.evidence);
}

/** Real package compatibility checks. No SMTP server, HTTP calls or test shims. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));

describe("approved dependency remediation", () => {
  it("pins the patched process launcher and CSV parser used by CI and provider imports", () => {
    expect(pkg.dependencies["csv-parse"]).toBe("7.0.3");
    expect(pkg.overrides["cross-spawn@7"]).toBe("7.1.2");
    for (const [name, version] of [["csv-parse", "7.0.3"], ["cross-spawn", "7.1.2"]]) {
      const entries = Object.entries(lock.packages).filter(([path]) => path.endsWith("node_modules/" + name));
      expect(entries.length).toBeGreaterThan(0);
      for (const [, entry] of entries) expect(entry).toMatchObject({ version });
    }
  });

  it("preserves the supported runtime and pins both major migrations", () => {
    expect(pkg.engines.node).toBe(">=22.22.2 <23");
    expect(lock.packages[""].engines.node).toBe(pkg.engines.node);
    expect(pkg.dependencies.nodemailer).toBe("10.6.10");
    expect(pkg.devDependencies.vitest).toBe("5.1.2");
    expect(require("nodemailer/package.json").version).toBe("10.6.10");
    expect(require("vitest/package.json").version).toBe("5.1.2");
    expect(require("@vitest/mocker/package.json").version).toBe("5.1.2");
  });

  it("resolves every Undici in the tree, E2B's included, to the fixed 8.x release", () => {
    // GHSA-4qv8-2p9j-2685, GHSA-f72v-6w45-q472, GHSA-xjj6-f33q-929c (2026-10-24) are fixed in 8.12.3 and 7.30.1.
    // The 8.x floor is now 8.14.1, the minimum E2B 2.68 and jsdom 31 declare. E2B 2.68 uses Undici 8 directly,
    // so its Undici 7 dependency and its `undici8` alias are gone; the 7.x override still guards any future consumer.
    expect(pkg.overrides["undici@8"]).toBe("8.14.1");
    expect(pkg.overrides["undici@7"]).toBe("7.30.1");
    expect(require("undici/package.json").version).toBe("8.14.1");
    expect(typeof require("undici").fetch).toBe("function");
    const e2bRequire = createRequire(require.resolve("e2b/package.json"));
    expect(e2bRequire("undici/package.json").version).toBe("8.14.1");
    expect(typeof e2bRequire("undici").fetch).toBe("function");
    const undici = Object.entries(lock.packages).filter(
      ([path, entry]) => path.endsWith("node_modules/undici") || (entry as { name?: string }).name === "undici",
    );
    expect(undici.length).toBeGreaterThan(0);
    for (const [, entry] of undici) expect(entry).toMatchObject({ version: "8.14.1" });
  });

  it("keeps E2B's tar on the release pinned after the 3 December advisories", () => {
    expect(pkg.overrides.e2b.tar).toBe("8.1.12");
    const e2bRequire = createRequire(require.resolve("e2b/package.json"));
    expect(e2bRequire("tar/package.json").version).toBe("8.1.12");
  });

  it.each([
    // brace-expansion 1 came only with minimatch 3, now vendor/minimatch3-compat over minimatch 11.
    // Every consumer is named and resolved the way it resolves it, so hoisting cannot hide another copy.
    ["minimatch-v11", "5.0.12"],
    ["glob", "5.0.12"],
    ["@typescript-eslint/typescript-estree", "5.0.12"],
  ])("retains normal expansion behavior in what %s resolves", (consumer, version) => {
    const from = createRequire(path.join(root, "node_modules", consumer, "package.json"));
    const manifest = from.resolve("brace-expansion/package.json");
    expect(JSON.parse(fs.readFileSync(manifest, "utf8")).version).toBe(version);
    const directory = path.dirname(manifest);
    const loaded = require(directory);
    const expand = typeof loaded === "function" ? loaded : loaded.expand ?? loaded.default;
    expect(expand("src/{one,two}/file{1,2}.ts")).toEqual([
      "src/one/file1.ts", "src/one/file2.ts", "src/two/file1.ts", "src/two/file2.ts",
    ]);
  });

  it("loads the overridden PostCSS through Next and retains CSS/source-map processing", async () => {
    const nextRequire = createRequire(require.resolve("next/package.json"));
    expect(nextRequire("postcss/package.json").version).toBe("8.5.23");
    const postcss = nextRequire("postcss") as typeof import("postcss").default;
    const css = ".card { color: red; --spacing: 8px; }\n@media (width > 600px) { .card { display: grid; } }";
    const result = await postcss([]).process(css, {
      from: path.join(root, "compat-input.css"),
      to: path.join(root, "compat-output.css"),
      map: { inline: false, annotation: false, sourcesContent: true },
    });
    expect(result.css).toBe(css);
    expect(result.root.nodes).toHaveLength(2);
    expect(result.warnings()).toEqual([]);
    expect(result.map?.toJSON()).toMatchObject({ version: 3, sourcesContent: [css] });
  });

  it("keeps Nodemailer's ESM/CommonJS transport APIs and SMTP URL parsing compatible", async () => {
    const imported = await import("nodemailer");
    const api = typeof imported.createTransport === "function" ? imported : imported.default;
    expect(typeof api.createTransport).toBe("function");
    expect(typeof require("nodemailer").createTransport).toBe("function");
    const transport = api.createTransport("smtp://test%3Auser:dummy-password@example.invalid:2525/?secure=false");
    try {
      expect(transport).toHaveProperty("options.host", "example.invalid");
      expect(transport).toHaveProperty("options.port", 2525);
      expect(transport).toHaveProperty("options.auth.user", "test:user");
      expect(typeof transport.sendMail).toBe("function");
      expect(typeof transport.close).toBe("function");
    } finally { transport.close(); }
  });

  it("produces a real buffered email with the string recipient shape used by both callers", async () => {
    const imported = await import("nodemailer");
    const api = typeof imported.createTransport === "function" ? imported : imported.default;
    const transport = api.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    try {
      const sent = await transport.sendMail({
        from: "Zenith <sender@example.test>", to: "Operator <recipient@example.test>",
        subject: "Dependency compatibility", text: "dependency-remediation-body", disableFileAccess: true, disableUrlAccess: true,
      });
      expect(sent.envelope).toEqual({ from: "sender@example.test", to: ["recipient@example.test"] });
      expect(sent.messageId).toMatch(/^<.+>$/);
      if (!Buffer.isBuffer(sent.message)) throw new Error("Expected a buffered MIME message");
      const mime = sent.message.toString("utf8");
      expect(mime).toContain("Subject: Dependency compatibility");
      expect(mime).toContain("dependency-remediation-body");
    } finally { transport.close(); }
  });
});

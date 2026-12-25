/**
 * Recorded-shape GitHub fixtures: a monorepo with two Dockerfiles, a repository without one, an archived one and an
 * empty one. Response shapes follow GitHub's REST documentation; every value is synthetic and no request leaves the process.
 */
import { gzipSync } from "node:zlib";

export function tarball(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  const entries: [string, string][] = [["repo-root/", ""], ...Object.entries(files).map(([k, v]): [string, string] => [`repo-root/${k}`, v])];
  for (const [name, text] of entries) {
    const body = Buffer.from(text), header = Buffer.alloc(512), dir = name.endsWith("/");
    header.write(name, 0, 100, "utf8"); header.write((dir ? "0000755" : "0000644") + "\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii"); header.write("0000000\0", 116, 8, "ascii");
    header.write(body.length.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii"); header.write("00000000000\0", 136, 12, "ascii");
    header.fill(" ", 148, 156); header.write(dir ? "5" : "0", 156, 1, "ascii"); header.write("ustar\0", 257, 6, "ascii"); header.write("00", 263, 2, "ascii");
    let sum = 0; for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

/** Deterministic tree objects for the files, keyed by sha; the commit itself resolves to the root tree. */
export function treesFor(commit: string, files: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let next = 1;
  const sha = () => (next++).toString(16).padStart(40, "e");
  const build = (prefix: string, key: string) => {
    const names = [...new Set(Object.keys(files).filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length).split("/")[0]))];
    out[key] = { truncated: false, tree: names.map(name => {
      const id = sha();
      if (files[prefix + name] !== undefined) return { path: name, type: "blob", mode: "100644", sha: id };
      build(`${prefix}${name}/`, id);
      return { path: name, type: "tree", mode: "040000", sha: id };
    }) };
  };
  build("", commit);
  return out;
}

export const MONOREPO_FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true, workspaces: ["apps/*"] }, null, 2),
  "apps/web/Dockerfile": "FROM node:22-alpine\nWORKDIR /app\nCOPY package.json server.js ./\nEXPOSE 8080\nCMD [\"node\",\"server.js\"]\n",
  "apps/web/package.json": JSON.stringify({ name: "web", scripts: { start: "node server.js" }, dependencies: { express: "4.0.0", pg: "8.0.0" } }, null, 2),
  "apps/web/server.js": "const express = require('express');\nconst app = express();\nconst { Pool } = require('pg');\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL });\napp.get('/healthz', (_q, r) => r.send('ok'));\napp.listen(8080);\n",
  "apps/api/Dockerfile": "FROM node:22-alpine\nWORKDIR /app\nCOPY package.json ./package.json\nCOPY apps/api ./apps/api\nEXPOSE 9000\nCMD [\"node\",\"apps/api/index.js\"]\n",
  "apps/api/Dockerfile.dev": "FROM node:22-alpine\nEXPOSE 9100\nCMD [\"node\",\"index.js\"]\n",
  "apps/api/package.json": JSON.stringify({ name: "api", scripts: { start: "node index.js" }, dependencies: { express: "4.0.0" } }, null, 2),
  "apps/api/index.js": "const express = require('express');\nconst key = process.env.STRIPE_SECRET_KEY;\nexpress().listen(9000);\n",
};
export const NO_DOCKERFILE_FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "plain", scripts: { start: "node index.js" }, dependencies: { express: "4.0.0" } }, null, 2),
  "index.js": "require('express')().listen(process.env.PORT);\n",
};

export const FIXTURE_COMMIT = "a".repeat(40);

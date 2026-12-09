/**
 * Golden fixtures: small, real-looking repository trees under `fixtures/<shape>/`, read from
 * disk into the same `snapshotFromFiles` intake every other path uses. No network.
 *
 * Source files in the fixtures carry a trailing `.src` (`app.js.src`) so the repository's own
 * TypeScript and ESLint runs never type-check or lint them; the loader strips it.
 */
import fs from "node:fs";
import path from "node:path";
import { analyzeRepository, proposeArchitecture, snapshotFromFiles, type AppRequirements, type ArchitectureProposal, type RepoSnapshot } from "@/lib/analysis";

const ROOT = path.join(__dirname, "fixtures");

/** Every file under `fixtures/<shape>/`, keyed by its path relative to that directory. */
export function readFixture(shape: string): Record<string, string> {
  const base = path.join(ROOT, shape);
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out[path.relative(base, full).split(path.sep).join("/").replace(/\.src$/, "")] = fs.readFileSync(full, "utf8");
    }
  };
  walk(base);
  return out;
}

export interface Golden {
  snapshot: RepoSnapshot;
  req: AppRequirements;
  proposal: ArchitectureProposal;
}

export function golden(shape: string, repo = `https://github.com/example/${shape}`): Golden {
  const snapshot = snapshotFromFiles(readFixture(shape), { source: { kind: "github", repo, commit: "0".repeat(40) } });
  const req = analyzeRepository(snapshot);
  return { snapshot, req, proposal: proposeArchitecture(req, { environmentClass: "sandbox" }) };
}

/** `name[kind]:port@root` for every proposed service candidate, sorted: a compact shape to assert on. */
export const serviceShapes = (req: AppRequirements): string[] =>
  req.services.map(({ value: s }) => `${s.name}[${s.kind}]${s.port ? `:${s.port.value}` : ""}@${s.root || "."}`).sort();

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { analyzeRepository, proposeArchitecture, snapshotFromGithub, snapshotFromTarball } from "@/lib/analysis";
const REPOS = process.env.REPOS_DIR!; const OUT = process.env.OUT_DIR!;
const list: [string, string, string][] = JSON.parse(process.env.LIST!);
(async () => {
  for (const [dir, owner, repo] of list) {
    const sha = execFileSync("git", ["-C", `${REPOS}/${dir}`, "rev-parse", "HEAD"]).toString().trim();
    let snap; let intake = "github-live";
    const t0 = Date.now();
    try { snap = await snapshotFromGithub({ owner, repo, ref: sha }); }
    catch (e) { intake = `local-tarball (github failed: ${(e as Error).message})`;
      const tgz = execFileSync("git", ["-C", `${REPOS}/${dir}`, "archive", "--format=tar.gz", "--prefix=x/", "HEAD"], { maxBuffer: 1 << 30 });
      snap = snapshotFromTarball(tgz, {}, { source: { kind: "github", repo: `https://github.com/${owner}/${repo}`, ref: sha }, stripComponents: 1 }); }
    const req = analyzeRepository(snap);
    let proposal: unknown; let proposalError: string | undefined;
    try { proposal = proposeArchitecture(req, { environmentClass: "sandbox" }); } catch (e) { proposalError = String(e); }
    const ms = Date.now() - t0;
    writeFileSync(`${OUT}/${dir}.json`, JSON.stringify({ repo: `${owner}/${repo}`, commit: sha, intake, ms, requirements: req, proposal, proposalError }, null, 2));
    const p = proposal as any;
    console.log(`== ${dir} (${owner}/${repo}@${sha.slice(0,7)}) intake=${intake} ${ms}ms files=${req.fileCount}`);
    console.log("  runtimes:", req.runtimes.map(r => `${r.value.language}${r.value.version ? "@" + r.value.version : ""}@${r.value.root || "."}`).join(", "));
    console.log("  frameworks:", req.frameworks.map(f => `${f.value.name}@${f.value.root || "."}`).join(", "));
    console.log("  services:", req.services.map(s => `${s.value.name}[${s.value.kind}] root=${s.value.root || "."} port=${s.value.port?.value ?? "?"} start=${s.value.startCommand?.value ?? (s.value.image ? "image:" + s.value.image : "?")} health=${s.value.healthPath?.value ?? "-"} (${s.confidence})`).join("\n            "));
    console.log("  builds:", req.builds.map(b => `${b.value.root || "."}:${b.value.strategy}${b.value.dockerfile ? "(" + b.value.dockerfile + ")" : ""}`).join(", "));
    console.log("  datastores:", req.datastores.map(d => `${d.value.kind}${d.value.engine ? "/" + d.value.engine : ""}@${d.value.root || "."}(${d.confidence})`).join(", "));
    console.log("  migrations:", req.migrations.map(m => `${m.value.tool}`).join(", "));
    console.log("  env:", req.envVars.length, req.envVars.slice(0, 12).map(e => `${e.value.name}${e.value.classification === "secret" ? "*" : ""}`).join(" "));
    console.log("  infra:", req.infrastructure.map(i => `${i.value.kind}:${(i.value as any).path ?? ""}`).join(", "));
    console.log("  monorepo:", req.monorepo ? `${req.monorepo.value.tool} ${req.monorepo.value.packages.length}pkgs` : "-");
    console.log("  findings:", req.findings.length, "unknowns:", req.unknowns.length, "risks:", req.risks.length);
    for (const u of req.unknowns) console.log("    ? " + u);
    for (const r of req.risks) console.log("    ! " + r);
    if (proposalError) console.log("  PROPOSAL ERROR", proposalError);
    else { console.log("  proposal confidence:", p.confidence, "resources:", (p.manifest?.resources ?? p.manifest?.services ?? []).length ?? "?", "keys:", Object.keys(p).join(",")); for (const u of p.unresolved ?? []) console.log("    U " + u); }
  }
})();

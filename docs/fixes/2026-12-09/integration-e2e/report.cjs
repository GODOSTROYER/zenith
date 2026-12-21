/* eslint-disable -- standalone local E2E harness helper, not application code */
// Renders results.md from results.json (+ results-demo.json and keyless-refuse log, when present).
const fs = require("node:fs");
const path = require("node:path");
const H = __dirname;
const r = JSON.parse(fs.readFileSync(path.join(H, "results.json"), "utf8"));
const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
const why = (s) => [...s.checks.filter((c) => !c.ok).map((c) => `${c.label}: ${JSON.stringify(c.detail ?? "").slice(0, 220)}`), ...s.errors].join("; ") || "—";
let md = `# Integration E2E — integration/prod-2026-12-09 (${r.finishedAt})\n\nAuth-on production build (\`next start :3400\`, local Supabase + Mailpit, mock GitHub preloaded). Account \`${r.email}\`. Raw data: \`results.json\`, log: \`logs/e2e.log\`.\n\n| Step | What | Result | Checks | Failures / exact error |\n|---|---|---|---|---|\n`;
for (const s of r.steps) md += `| ${s.id} | ${esc(s.name)} | **${s.status.toUpperCase()}** | ${s.checks.filter((c) => c.ok).length}/${s.checks.length} | ${esc(why(s))} |\n`;
const demoFile = path.join(H, "results-demo.json");
if (fs.existsSync(demoFile)) {
  const d = JSON.parse(fs.readFileSync(demoFile, "utf8"));
  const refuse = fs.existsSync(path.join(H, "logs/server-keyless-refuse.log")) ? fs.readFileSync(path.join(H, "logs/server-keyless-refuse.log"), "utf8") : "";
  const code = (/EXIT CODE (\d+)/.exec(refuse) || [])[1];
  md += `\n## Keyless production build (:3401)\n\n| Step | What | Result | Failures |\n|---|---|---|---|\n`;
  md += `| C1 | No keys, no ZENITH_DEMO_MODE → refuses to boot | **${/REFUSING TO START/.test(refuse) && code === "1" ? "PASS" : "FAIL"}** | exit code ${code ?? "?"}; see logs/server-keyless-refuse.log |\n`;
  for (const s of d) md += `| ${s.id} | ${esc(s.name)} | **${s.status.toUpperCase()}** | ${esc(why(s))} |\n`;
}
md += `\nScreenshots: \`docs/fixes/2026-12-09/shots/integration/\` (\`NNx-name-desktop.png\` 1440×900, \`-mobile.png\` 390×844, both deviceScaleFactor 2).\n`;
fs.writeFileSync(path.join(H, "results.md"), md);
console.log(md);

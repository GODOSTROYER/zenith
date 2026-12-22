import { mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, URL as NodeURL } from "node:url";

/** Test-only, opt-in. Add individual synthetic fixtures here; never pass in a real account or route. */
const REVIEW_FIXTURES = ["github-import", "workspace-cloud-overview", "workspace-cloud-mixed", "workspace-aws-ownership", "project-aws-ownership", "workspace-accounts-read-failure", "workspace-accounts-read-stale", "environment-settings-evidence", "environment-settings-warning", "environment-create-unavailable", "environment-create-review", "environment-target-change-unavailable", "environment-target-change-review", "service-manifest-comparison", "service-manifest-recovery", "aws-hosting-ownership-review", "aws-hosting-ownership-recorded", "recovery-overview-failed", "recovery-overview-first-failure", "recovery-detail-attempt", "recovery-detail-unknown", "recovery-stopped-aws", "recovery-stopped-sandbox", "recorded-journal-incident", "recorded-journal-empty", "recorded-journal-partial", "workspace-onboarding-start", "workspace-onboarding-resume", "workspace-onboarding-unavailable", "workspace-onboarding-samples", "workspace-tour-optional", "workspace-tour-viewer", "workspace-tour-usage"] as const;
export type ReviewFixture = typeof REVIEW_FIXTURES[number];

export function captureReviewFragment(fixture: ReviewFixture, mounted: HTMLElement) {
  const dir = process.env.ZENITH_SYNTHETIC_REVIEW_DIR;
  if (!dir) return; // Ordinary tests produce no files.
  if (!REVIEW_FIXTURES.includes(fixture)) throw new Error("Unknown synthetic review fixture.");
  if (process.env.VITEST !== "true") throw new Error("Review capture requires a synthetic Vitest fixture.");
  if (!isAbsolute(dir)) throw new Error("Use an absolute output directory outside the repository.");
  const root = realpathSync(fileURLToPath(new NodeURL("../../", import.meta.url)));
  const outside = (path: string) => {
    const rel = relative(root, path);
    if (!rel || (!rel.startsWith(".." + sep) && !isAbsolute(rel))) throw new Error("Review artifacts must stay outside the checkout.");
  };
  outside(resolve(dir)); mkdirSync(dir, { recursive: true }); outside(realpathSync(dir));
  const markup = mounted.innerHTML;
  // Fail rather than hide fixture data or produce a screenshot that never existed.
  if (/SECRET-(?:COMMAND|MIGRATION)-CANARY|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(markup) ||
    Array.from(mounted.querySelectorAll<HTMLInputElement>('input[type="password"]')).some(input => input.value)) {
    throw new Error("Refusing to export a fixture containing test-only secret material.");
  }
  const file = join(dir, fixture + ".html"), tmp = file + "." + process.pid + ".tmp";
  writeFileSync(tmp, markup, { encoding: "utf8", mode: 0o600, flag: "wx" }); renameSync(tmp, file);
}

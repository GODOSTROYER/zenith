/**
 * Offline acceptance-register checks. Deliberately do not import app code,
 * load .env, execute evidence commands, start jobs, or contact a provider.
 */
import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const read = (file) => readFileSync(resolve(root, file), "utf8");
const register = JSON.parse(read("docs/redesign/decision-evidence.json"));
const ledger = read("docs/redesign/STUBS.md");
const status = read("docs/redesign/STUB-STATUS.md");
const reviewBranch = "review/zenith-dashboard-stubs";
const tracks = new Set(["fixture", "preview-only", "disabled", "substitute"]);

function requireKeys(value, keys, label) {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), label + " must be an object");
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), label + " has unexpected or missing fields");
}

function requireText(value, label) {
  assert(typeof value === "string" && value.trim().length > 0, label + " needs a nonempty value");
}

function stubKinds(markdown) {
  const map = new Map();
  for (const [, id, kind] of markdown.matchAll(/^\| `([\w.]+)` \| (read|write) \|/gm)) {
    assert(!map.has(id), `duplicate definition ${id}`);
    map.set(id, kind);
  }
  return map;
}

function decisionIds(markdown) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.indexOf("## The 66 decision-dependent entries");
  assert(start >= 0, "canonical 66-item decision section missing from STUB-STATUS.md");
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const table = lines.slice(start + 1, end < 0 ? undefined : end);
  const groups = new Map();
  const seen = new Set();
  for (const line of table) {
    const row = /^\| ([^|]+) \| (\d+) \| ([^|]+) \|$/.exec(line);
    if (!row) continue;
    const [, label, count, entries] = row;
    const ids = Array.from(entries.matchAll(/`([\w.]+)`/g), ([, id]) => id);
    assert.equal(ids.length, Number(count), `count mismatch in ${label}`);
    assert(!groups.has(label), `duplicate decision ${label}`);
    for (const id of ids) {
      assert(!seen.has(id), `duplicate canonical ID ${id}`);
      seen.add(id);
    }
    groups.set(label, ids);
  }
  assert.equal(groups.size, 11, "expected all 11 canonical decisions");
  assert.equal(seen.size, 66, "expected all 66 canonical IDs");
  return groups;
}

function requirePath(path, prefixes, label) {
  requireText(path, label);
  assert(
    /^[A-Za-z0-9_()[\].@\/-]+$/.test(path)
      && path.split("/").every((part) => part !== "" && !part.startsWith("."))
      && prefixes.some((prefix) => path.startsWith(prefix)),
    label + " must be an explicit repo-relative source path"
  );
}

function resolveEvidence(path) {
  const absolute = realpathSync(resolve(root, path));
  assert.equal(relative(root, absolute).split(sep).join("/"), path, "evidence path must not traverse symlinks");
  assert(statSync(absolute).isFile(), "evidence path must be a regular file");
  return absolute;
}

function validateEvidence(records, items, source = resolveEvidence, testText = (file) => readFileSync(file, "utf8")) {
  assert(records !== null && typeof records === "object" && !Array.isArray(records), "localEvidence must be a map");
  for (const [id, record] of Object.entries(records)) {
    const item = items.get(id);
    assert(item, `evidence does not name a registered ID: ${id}`);
    const result = record?.result;
    assert(["fixture-pass", "disabled-pass", "partial", "blocked"].includes(result), `invalid local result for ${id}`);
    assert(item.track !== "disabled" || result !== "fixture-pass", `${id} is intentionally disabled by scope`);
    requireKeys(record, result === "blocked" ? ["result", "note"] : ["result", "note", "entrypoints", "tests"], id);
    requireText(record.note, id + " note");
    if (result === "blocked") continue;
    assert(Array.isArray(record.entrypoints) && record.entrypoints.length > 0, id + " needs implementation references");
    assert(Array.isArray(record.tests) && record.tests.length > 0, id + " needs product test references");
    for (const path of record.entrypoints) {
      requirePath(path, ["src/", "workers/", "scripts/"], id + " entry point");
      assert.notEqual(path, "scripts/redesign/decision-acceptance.test.mjs", "register coverage is not product evidence");
      source(path);
    }
    for (const spec of record.tests) {
      requireKeys(spec, ["path", "case"], id + " test");
      requirePath(spec.path, ["tests/"], id + " test path");
      assert(/\.(?:test|spec)\.[mc]?[tj]sx?$/.test(spec.path), id + " must reference a test file");
      requireText(spec.case, id + " test case");
      assert(testText(source(spec.path)).includes(spec.case), `missing referenced test text: ${id} in ${spec.path}`);
    }
  }
}

function validateRegister(data) {
  requireKeys(data, ["version", "boundary", "decisions", "localEvidence"], "register");
  assert.equal(data.version, 1);
  assert.deepEqual(data.boundary, {
    mode: "local-fixtures-only",
    managedPlanningTarget: "aws",
    stagingAuthorized: false,
    productionAuthorized: false,
  }, "this review register must not grant live authority or select a runtime");
  const expected = decisionIds(status);
  const kinds = stubKinds(ledger);
  const groups = new Set();
  const items = new Map();
  const counted = { read: 0, write: 0 };
  assert(Array.isArray(data.decisions), "decisions must be an array");
  for (const decision of data.decisions) {
    requireKeys(decision, ["decision", "items"], "decision");
    const label = decision.decision;
    assert(expected.has(label) && !groups.has(label), `unknown or duplicate decision: ${label}`);
    groups.add(label);
    assert(Array.isArray(decision.items), label + " must have a list of items");

    for (const item of decision.items) {
      const id = item?.id;
      requireKeys(item, ["id", "kind", "track", "acceptance"], String(id));
      assert(kinds.has(id) && !items.has(id), `unknown or duplicate stub: ${id}`);
      assert.equal(item.kind, kinds.get(id), `read/write mismatch for ${id}`);
      assert(tracks.has(item.track), `unexpected acceptance track for ${id}`);
      requireText(item.acceptance, id + " acceptance check");
      items.set(id, item);
      counted[item.kind] += 1;
    }
    assert.deepEqual(
      decision.items.map((item) => item.id).sort(),
      [...expected.get(label)].sort(),
      `IDs in ${label} do not match the canonical decision`
    );
  }
  assert.equal(groups.size, expected.size, "all decisions must be covered");
  assert.deepEqual(counted, { read: 30, write: 36 }, "canonical read/write split has changed");

  for (const id of [
    ...expected.get("Project permissions"),
    "promotions.promoteSelected",
    "backups.switchConnection",
    "backups.approveSwitch",
    "environments.overlay",
    "environments.setOverlay",
    "domains.setPrimaryAddress",
  ]) {
    assert.equal(items.get(id).track, "disabled", `${id} is intentionally disabled by scope`);
  }
  for (const id of ["drift.restore", "promotions.plan", "recovery.apply", "domains.routingRecord"]) {
    assert.equal(items.get(id).track, "preview-only", `${id} is review-only in this scope`);
  }
  assert.equal(items.get("manifest.sourceFile").track, "substitute", "YAML is an export, not Git sync");
  validateEvidence(data.localEvidence, items);
  return items;
}

function requireReviewDeployGuard(vercel, mustBePresent) {
  const branches = vercel.git?.deploymentEnabled;
  if (!mustBePresent && !Object.hasOwn(branches ?? {}, reviewBranch)) return;
  assert.equal(branches?.[reviewBranch], false, `Vercel deployments must be explicitly disabled for ${reviewBranch}`);
}

test("all 66 IDs have one canonical decision, operation kind and acceptance check", () => {
  const items = validateRegister(register);
  assert.equal(items.size, 66);
});

test("removing or duplicating a decision item, or changing its kind, fails the register", () => {
  const missing = structuredClone(register);
  missing.decisions[0].items.pop();
  assert.throws(() => validateRegister(missing), /do not match the canonical decision/);

  const duplicate = structuredClone(register);
  duplicate.decisions[0].items.push({ ...duplicate.decisions[0].items[0] });
  assert.throws(() => validateRegister(duplicate), /duplicate stub/);

  const wrongKind = structuredClone(register);
  wrongKind.decisions[0].items[0].kind = "read";
  assert.throws(() => validateRegister(wrongKind), /read\/write mismatch/);
});

test("moving an item between decisions cannot pass by keeping the total", () => {
  const changed = structuredClone(register);
  const first = changed.decisions[0].items;
  const next = changed.decisions[1].items;
  [first[0], next[0]] = [next[0], first[0]];
  assert.throws(() => validateRegister(changed), /do not match the canonical decision/);
});

test("AWS planning is not runtime enablement or permission to access staging or production", () => {
  for (const [key, value] of [
    ["stagingAuthorized", true],
    ["productionAuthorized", true],
    ["mode", "provider"],
    ["runtime", "aws"],
  ]) {
    const changed = structuredClone(register);
    changed.boundary[key] = value;
    assert.throws(() => validateRegister(changed), /must not grant live authority or select a runtime/);
  }
});

test("deferred actions cannot be relabeled as enabled or as fixture passes", () => {
  const changed = structuredClone(register);
  const cutover = changed.decisions.flatMap((group) => group.items).find((item) => item.id === "backups.switchConnection");
  cutover.track = "fixture";
  assert.throws(() => validateRegister(changed), /intentionally disabled by scope/);

  const relabeled = structuredClone(register);
  relabeled.localEvidence["access.invite"] = { result: "fixture-pass" };
  assert.throws(() => validateRegister(relabeled), /intentionally disabled by scope/);
});

test("evidence must be local, scoped to a known ID and backed by a named product test", () => {
  const items = validateRegister(register);
  const example = {
    result: "fixture-pass",
    note: "A synthesized example for validating the register, not a product claim.",
    entrypoints: ["src/example.ts"],
    tests: [{ path: "tests/example.test.ts", case: "checks the fixture" }],
  };
  let reads = 0;
  const readExample = () => {
    reads += 1;
    return 'test("checks the fixture", () => {});';
  };
  const exampleSources = (path) => path;
  assert.doesNotThrow(() => validateEvidence({ "metrics.current": example }, items, exampleSources, readExample));
  assert.equal(reads, 1);
  assert.throws(
    () => validateEvidence({ "metrics.unknown": example }, items, exampleSources, readExample),
    /evidence does not name a registered ID/
  );
  assert.throws(
    () => validateEvidence({ "metrics.current": { ...example, result: "provider-pass" } }, items, exampleSources, readExample),
    /invalid local result/
  );
  assert.throws(
    () => validateEvidence({ "metrics.current": { ...example, tests: [] } }, items, exampleSources, readExample),
    /needs product test references/
  );
  assert.throws(
    () => validateEvidence({ "metrics.current": { ...example, tests: [{ path: "tests/fixtures.ts", case: "fixture" }] } }, items, exampleSources, readExample),
    /must reference a test file/
  );
  assert.equal(reads, 1, "invalid evidence must not be opened");
  assert.throws(
    () => validateEvidence({ "metrics.current": example }, items, exampleSources, () => "unrelated text"),
    /missing referenced test text/
  );
});

test("the deployment guard is exact and false, not an absent entry or a string", () => {
  assert.doesNotThrow(() => requireReviewDeployGuard({}, false));
  assert.doesNotThrow(() => requireReviewDeployGuard({ git: { deploymentEnabled: { [reviewBranch]: false } } }, true));
  assert.throws(() => requireReviewDeployGuard({}, true), /must be explicitly disabled/);
  for (const enabled of [true, "false"]) {
    assert.throws(
      () => requireReviewDeployGuard({ git: { deploymentEnabled: { [reviewBranch]: enabled } } }, false),
      /must be explicitly disabled/
    );
  }
});

test("current Vercel configuration preserves the review guard, requiring it for publication", () => {
  requireReviewDeployGuard(JSON.parse(read("vercel.json")), process.env.ZENITH_REVIEW_PUBLICATION === "1");
});

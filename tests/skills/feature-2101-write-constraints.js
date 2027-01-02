"use strict";
// tests/skills/feature-2101-write-constraints.js
// Tests: bin/lib/skill-driver/write-constraints.js
// Tags: TL2, write-constraints, skill-driver, size-limits, comment-block, case-markers, scope:issue-specific, issue-2101
// The constraint lines a writer launch carries. Each case runs the shared part in a child process, whose working
// directory is a fixture repo and whose .env is in a temp dir. The expected values are read from the SSOTs.
// TL3 gap (what this test does NOT catch):
// - a main conversation that leaves the printed lines out of the writer's prompt
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, gitInit, isolate } = require("../lib/harness");
const { LIMITS } = require("../../hooks/lib/size-limits");
const { entriesWhere } =require("../../hooks/lib/test-language-registry");
const { caseMarkerOff } = require("../../hooks/lib/test-gates/placement");
const { SSOTS, breakEnv, values } = require("./feature-2101-write-constraints/kit");

const restoreEnv = isolate();
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete process.env[name];
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "write-constraints-")));
after(() => {
  restoreEnv();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

// repo(name, caseMarker): a fixture repo; without caseMarker it has no .agents.json.
function repo(name, caseMarker) {
  const dir = path.join(TMP, name);
  gitInit(dir);
  fs.mkdirSync(path.join(dir, "sub"));
  if (caseMarker) {
    const tests = { dir: "tests", categorization: "flat", testHarness: "off", caseMarker };
    fs.writeFileSync(path.join(dir, ".agents.json"), `${JSON.stringify({ version: 1, tests })}\n`);
  }
  assert.equal(caseMarkerOff(dir), caseMarker === "off");
  return dir;
}
const MARKED = repo("marked", "on");
const UNMARKED = repo("unmarked", "off");
const PLAIN = repo("plain");
const NO_REPO = path.join(TMP, "no repo");
fs.mkdirSync(NO_REPO);

const ENV_FILE = ["COMMENT_BLOCK_MAX_LINES=17", "CODE_FILE_EXTENSIONS=js;zig"];
const PRINT = path.join(__dirname, "feature-2101-write-constraints", "print.js");
function constraints({ cwd = MARKED, envFile = ENV_FILE, env = {} } = {}) {
  const root = fs.mkdtempSync(path.join(TMP, "agents-root-"));
  fs.writeFileSync(path.join(root, ".env"), `${envFile.join("\n")}\n`);
  const done = spawnSync(process.execPath, [PRINT], {
    cwd, encoding: "utf8", timeout: 30000, env: { ...process.env, AGENTS_MAIN_ROOT: root, GIT_CEILING_DIRECTORIES: TMP, ...env },
  });
  assert.equal(done.status, 0, `exit ${done.status}: ${done.stderr || done.error}`);
  const lines = done.stdout.split(/\r?\n/).filter(Boolean);
  return { shown: values(lines, "CONSTRAINT"), skipped: values(lines, "CONSTRAINT_SKIPPED"), steps: values(lines, "STEP"), lines, show: done.stdout };
}

const hasAll = (line, list) => list.every((v) => new RegExp(`\\b${v}\\b`).test(line));
const LANGUAGES = entriesWhere("case-marker");
// Which constraints a run shows; `comment` is recognised by the limit and the extension of the fixture .env.
const shows = (r) => ({
  size: r.shown.some((l) => hasAll(l, ["code", "prompt", "docs"].map((k) => LIMITS[k].hard))),
  comment: r.shown.some((l) => hasAll(l, [17, "zig"])),
  marker: LANGUAGES.every((e) => r.shown.some((l) => l.includes(e.notationDoc))),
  anyMarker: LANGUAGES.some((e) => r.show.includes(e.notationDoc)),
});
const ALL = { size: true, comment: true, marker: true, anyMarker: true };
const NO_MARKER = { marker: false, anyMarker: false };

caseBegin("values-from-the-ssots", "bin/lib/skill-driver/write-constraints.js");
test("the size limits, the comment limit of the .env and the marker of every language are shown", () => {
  assert.ok(LANGUAGES.length > 1);
  const r = constraints();
  assert.deepEqual(shows(r), ALL, r.show);
  for (const e of LANGUAGES) assert.ok(r.shown.some((l) => l.includes(e.diagnostics.markerWrapHint)), `${e.diagnostics.markerWrapHint}\n${r.show}`);
  assert.deepEqual([r.skipped, r.steps.length], [[], 1], r.show);
  assert.equal(r.lines.length, r.shown.length + 1, r.show);
});
test("the environment does not override the .env, as in the hook", () => {
  const r = constraints({ env: { COMMENT_BLOCK_MAX_LINES: "23", COMMENT_BLOCK_ENFORCE: "off" } });
  assert.deepEqual(shows(r), ALL, r.show);
});
caseEnd();

caseBegin("switched-off-constraints", "bin/lib/skill-driver/write-constraints.js");
test("COMMENT_BLOCK_ENFORCE=off leaves the comment limit out", () => {
  const r = constraints({ envFile: [...ENV_FILE, "COMMENT_BLOCK_ENFORCE=off"] });
  assert.deepEqual(shows(r), { ...ALL, comment: false }, r.show);
  assert.ok(!r.lines.some((l) => /\bzig\b/.test(l)), r.show);
  assert.deepEqual([r.skipped, r.steps.length], [[], 1], r.show);
});
test("a repo with its case markers off gets no marker, from any directory in it", () => {
  for (const cwd of [UNMARKED, path.join(UNMARKED, "sub")]) {
    const r = constraints({ cwd });
    assert.deepEqual(shows(r), { ...ALL, ...NO_MARKER }, r.show);
    assert.deepEqual([r.skipped, r.steps.length], [[], 1], r.show);
  }
});
test("a repo without settings and a directory in no repo get the markers", () => {
  for (const cwd of [PLAIN, NO_REPO]) {
    const r = constraints({ cwd });
    assert.deepEqual(shows(r), ALL, r.show);
  }
});
caseEnd();

caseBegin("unreadable-ssot", "bin/lib/skill-driver/write-constraints.js");
test("a constraint whose SSOT cannot be loaded is left out with one reason, the others stay", () => {
  const lost = { "size-limits": { size: false }, "comment-block-scan": { comment: false }, "load-env": { comment: false }, "test-language-registry": NO_MARKER };
  assert.deepEqual(Object.keys(lost), SSOTS);
  for (const [name, without] of Object.entries(lost)) {
    const r = constraints({ env: breakEnv([name]) });
    assert.deepEqual(shows(r), { ...ALL, ...without }, `${name}\n${r.show}`);
    assert.equal(r.skipped.length, 1, `${name}\n${r.show}`);
    assert.ok(r.skipped[0].includes(`fixture failure of ${name}`), r.show);
    assert.equal(r.steps.length, 1, r.show);
  }
});
test("with every SSOT unreadable only the reasons are left, without a step", () => {
  const r = constraints({ env: breakEnv(SSOTS) });
  assert.deepEqual([r.shown, r.steps, r.skipped.length, r.lines.length], [[], [], 3, 3], r.show);
});
caseEnd();

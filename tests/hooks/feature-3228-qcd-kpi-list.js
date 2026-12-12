"use strict";
// Tests: hooks/lib/qcd-kpi/kpi-list.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, pm-level, fail-open
// #3228 p3-9 (detail plan): kpiListLine() lazily requires bin/lib/qcd-kpi/set.js and lists the kpis[].id of the
// newest shipped set as `KPIs (v<N>): <ids> — read with `bin/qcd-kpi show``; null when the sets cannot be read
// or none is shipped. Each case runs list-probe.js in a child with sets-stub.js preloaded, so the set directory
// is redirected (QCD_TEST_SETS_DIR) or broken (QCD_TEST_SETS_MODE) without touching the checkout.
// Assumed: the `v<N>` label is the newest set's version, which equals the number in its file name (v<N>.json).
// TL3 gap: none — the line is pure data; its delivery into a hook output is pinned by the pm-level tests.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-kpi-list-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
const ROOT = path.resolve(__dirname, "..", "..");
const PROBE = path.join(__dirname, "feature-3228-qcd-kpi", "list-probe.js");
const STUB = path.join(__dirname, "feature-3228-qcd-kpi", "sets-stub.js");
const SETS = path.join(ROOT, "bin", "lib", "qcd-kpi", "sets");
const V1 = JSON.parse(fs.readFileSync(path.join(SETS, "v1.json"), "utf8"));
const lineOf = (version, ids) => `KPIs (v${version}): ${ids.join(" ")} — read with \`bin/qcd-kpi show\``;
let n = 0;

// probe(env) -> {first, second, threw, loadedBefore} of list-probe.js under the stub with env.
function probe(env = {}) {
  const e = Object.assign({}, process.env, { QCD_TEST_SETS_MODE: "", QCD_TEST_SETS_DIR: "" }, env);
  delete e.CLAUDE_CODE_SESSION_ID;
  const r = cp.spawnSync(process.execPath, ["--require", STUB, PROBE], { cwd: TMP, env: e, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`probe exit=${r.status}: ${String(r.stderr).split("\n").find((l) => /Error|Cannot find/.test(l)) || r.stderr}`);
  return JSON.parse(r.stdout);
}
// setsDir(sets) -> a fresh directory holding {file: set object} as JSON files.
function setsDir(sets) {
  const dir = path.join(TMP, `sets-${++n}`);
  fs.mkdirSync(dir);
  for (const [f, s] of Object.entries(sets)) fs.writeFileSync(path.join(dir, f), JSON.stringify(s, null, 2));
  return dir;
}
const withIds = (version, ids) => Object.assign({}, V1, { version, kpis: ids.map((id, i) => Object.assign({}, V1.kpis[i % V1.kpis.length], { id })) });

caseBegin("kpi-list-line", "hooks/lib/qcd-kpi/kpi-list.js");
test("3228 p3-9: the shipped v1 set gives the exact list line", () => {
  assert.strictEqual(probe().first, "KPIs (v1): Q1 Q2 Q3 Q4 Q5 Q6 Q7 D1 C1 C2 — read with `bin/qcd-kpi show`");
});
test("3228 p3-9: the line lists v1.json's kpis[].id in file order", () => {
  assert.strictEqual(probe().first, lineOf(V1.version, V1.kpis.map((k) => k.id)));
});
test("3228 p3-9: the newest version is read — v10 beats v2 and v1 (numeric, not text, order)", () => {
  const dir = setsDir({ "v1.json": V1, "v2.json": withIds(2, ["Q1", "Q2"]), "v10.json": withIds(10, ["Q1", "Q2", "X9"]) });
  assert.strictEqual(probe({ QCD_TEST_SETS_DIR: dir }).first, lineOf(10, ["Q1", "Q2", "X9"]));
});
test("3228 p3-9: a file that is not v<N>.json is not a version", () => {
  const dir = setsDir({ "v1.json": withIds(1, ["Q1"]), "v9.json.bak": withIds(9, ["Z1"]), "notes.json": withIds(8, ["Z2"]) });
  assert.strictEqual(probe({ QCD_TEST_SETS_DIR: dir }).first, lineOf(1, ["Q1"]));
});
test("3228 p3-9: a second call gives the same line (idempotent)", () => {
  const r = probe();
  assert.strictEqual(r.second, r.first);
});
test("3228 p3-9: set.js is required lazily, not when kpi-list.js loads", () => {
  const r = probe();
  assert.strictEqual(r.loadedBefore, false, "bin/lib/qcd-kpi/set.js was loaded at require time");
  assert.ok(typeof r.first === "string" && r.first.startsWith("KPIs (v"), JSON.stringify(r));
});
caseEnd();

caseBegin("kpi-list-null", "hooks/lib/qcd-kpi/kpi-list.js");
test("3228 p3-9: an unreadable set directory -> null, no throw", () => {
  const r = probe({ QCD_TEST_SETS_MODE: "throw" });
  assert.strictEqual(r.threw, null, r.threw);
  assert.strictEqual(r.first, null);
});
test("3228 p3-9: no shipped version -> null", () => {
  const r = probe({ QCD_TEST_SETS_MODE: "empty" });
  assert.strictEqual(r.threw, null, r.threw);
  assert.strictEqual(r.first, null);
});
test("3228 p3-9: a directory with no v<N>.json -> null", () => {
  const r = probe({ QCD_TEST_SETS_DIR: setsDir({ "readme.json": V1 }) });
  assert.strictEqual(r.threw, null, r.threw);
  assert.strictEqual(r.first, null);
});
test("3228 p3-9: a newest set that is not JSON -> null, no throw", () => {
  const dir = setsDir({ "v1.json": V1 });
  fs.writeFileSync(path.join(dir, "v2.json"), "{ not json");
  const r = probe({ QCD_TEST_SETS_DIR: dir });
  assert.strictEqual(r.threw, null, r.threw);
  assert.strictEqual(r.first, null);
});
caseEnd();

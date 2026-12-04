"use strict";
// Tests: bin/lib/tracker-fields/pm-field-kept.js, bin/lib/state-root-file.js
// Tags: TL2, scope:issue-specific, issue-3205, pm-field, migrate, state-root
// #3205: a board whose user chose to keep the retired pm field is recorded in tracker-pm-field-kept.json under the
// first state root (pm-field-kept.js), written whole and atomically through state-root-file.js.
// TL3 gap (what this test does NOT catch):
// - two processes recording a board at the same moment (the last whole write wins; no merge is attempted);
// - the legacy second state root: only listStateRoots()[0] (the pinned WORKFLOW_STATE_DIR here) is ever used.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => { restore(); });
const ROOT = path.resolve(__dirname, "..", "..");
const F = require(path.join(ROOT, "bin", "lib", "state-root-file"));
const K = require(path.join(ROOT, "bin", "lib", "tracker-fields", "pm-field-kept"));
const keptPath = () => path.join(process.env.WORKFLOW_STATE_DIR, K.KEPT_FILE);
const reset = () => fs.rmSync(keptPath(), { force: true });
const tmpLeft = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"));

caseBegin("state-root-file", "bin/lib/state-root-file.js");
test("R1 stateRootFile names a file directly under the first state root", () => {
  assert.strictEqual(F.stateRootFile("x.json"), path.join(process.env.WORKFLOW_STATE_DIR, "x.json"));
});
test("R2 readJsonFile: an absent or unparsable file is null, a JSON file is its value", () => {
  const p = F.stateRootFile("r2.json");
  assert.strictEqual(F.readJsonFile(p), null);
  fs.writeFileSync(p, "{not json");
  assert.strictEqual(F.readJsonFile(p), null);
  fs.writeFileSync(p, JSON.stringify({ a: [1] }));
  assert.deepStrictEqual(F.readJsonFile(p), { a: [1] });
});
test("R3 writeJsonAtomic makes the parent dir, replaces the file whole and leaves no temp file", () => {
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, "r3", "deep");
  const p = path.join(dir, "v.json");
  F.writeJsonAtomic(p, { v: 1 });
  F.writeJsonAtomic(p, { v: 2 });
  assert.deepStrictEqual(F.readJsonFile(p), { v: 2 });
  assert.deepStrictEqual(tmpLeft(dir), []);
});
test("R4 a failing rename throws and removes its temp file", () => {
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, "r4");
  const p = path.join(dir, "busy");
  fs.mkdirSync(path.join(p, "child"), { recursive: true }); // a non-empty dir where the file belongs
  assert.throws(() => F.writeJsonAtomic(p, { v: 1 }));
  assert.deepStrictEqual(tmpLeft(dir), [], "the temp file of a failed write was left behind");
});
caseEnd();

caseBegin("pm-field-kept", "bin/lib/tracker-fields/pm-field-kept.js");
test("K1 no record file -> no board is kept; an empty board name is never kept", () => {
  reset();
  assert.strictEqual(K.isKept("o/1"), false);
  assert.strictEqual(K.isKept(""), false);
  assert.strictEqual(K.isKept(null), false);
});
test("K2 recordKept writes {version:1, boards:{<board>: time}} and isKept matches the board case-insensitively", () => {
  reset();
  K.recordKept("Owner/7");
  const v = JSON.parse(fs.readFileSync(keptPath(), "utf8"));
  assert.strictEqual(v.version, 1);
  assert.deepStrictEqual(Object.keys(v.boards), ["owner/7"]);
  assert.ok(!Number.isNaN(Date.parse(v.boards["owner/7"])), JSON.stringify(v));
  assert.strictEqual(K.isKept("owner/7"), true);
  assert.strictEqual(K.isKept("OWNER/7"), true);
  assert.strictEqual(K.isKept("owner/8"), false);
});
test("K3 a second board keeps the first one", () => {
  reset();
  K.recordKept("a/1");
  K.recordKept("b/2");
  assert.deepStrictEqual([K.isKept("a/1"), K.isKept("b/2")], [true, true]);
});
test("K4 an unreadable or misshapen record reads as no board, and recordKept replaces it", () => {
  for (const body of ["{broken", JSON.stringify({ version: 1, boards: ["a/1"] }), JSON.stringify({ version: 1 })]) {
    fs.writeFileSync(keptPath(), body);
    assert.strictEqual(K.isKept("a/1"), false, body);
    assert.strictEqual(K.isKept("0"), false, body);
  }
  K.recordKept("c/3");
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(keptPath(), "utf8")).boards), ["c/3"]);
});
caseEnd();

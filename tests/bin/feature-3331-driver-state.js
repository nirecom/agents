#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/driver-state.js
// Tags: TL2, unit, driver-state, control-dir, feature-3331, scope:issue-specific, pwsh-not-required
// #3331: the state every skill driver keeps under <sid>.control/. The file names inside that
// directory are the module's own; the cases find the files by listing the directory.
// lang-check: ignore -- the non-ASCII title in state-round-trip is state data that must round-trip.

const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const MODULE = path.join(__dirname, "..", "..", "bin", "workflow", "lib", "driver-state.js");
const DRIVER = "issue-create";
const LIMIT = 2;

const restore = isolate();
const STATE_ROOT = process.env.WORKFLOW_STATE_DIR;
const FIXTURE_ROOT = path.dirname(STATE_ROOT);
after(restore);

let seq = 0;
let sid = "";
beforeEach(() => { sid = `sid-3331-${++seq}`; });

// Assumed API (driver and item are strings; the caller owns the state's content):
//   saveState(sid, driver, state)  throws when the state was not stored.
//   loadState(sid, driver) -> {ok: true, data} | {error: "not_found"|"unreadable"|"malformed", message}.
//   countAttempt(sid, driver, item, limit) -> {count, exceeded}; stores count, exceeded = count > limit,
//     throws when the stored counts cannot be read or written.
// All three throw on an invalid sid or driver name.
function load() {
  let mod;
  try { mod = require(MODULE); } catch (e) { return assert.fail(`driver-state.js not loadable: ${String(e.message).split("\n")[0]}`); }
  for (const name of ["saveState", "loadState", "countAttempt"]) assert.strictEqual(typeof mod[name], "function", `${name} is not exported`);
  return mod;
}

// inChild(fn, ...args) -> what the exported function returns in a separate process.
function inChild(fn, ...args) {
  const code = "const [m, f, a] = process.argv.slice(1); process.stdout.write(JSON.stringify(require(m)[f](...JSON.parse(a))) || 'null');";
  const done = spawnSync(process.execPath, ["-e", code, MODULE, fn, JSON.stringify(args)], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(done.status, 0, `child ${fn} failed: ${done.stderr || done.error}`);
  return JSON.parse(done.stdout);
}

const controlDir = (s) => path.join(STATE_ROOT, `${s}.control`);

function storedFiles(s) {
  const files = fs.readdirSync(controlDir(s)).map((n) => path.join(controlDir(s), n));
  assert.ok(files.length > 0, "nothing was stored in the control directory");
  return files;
}

function replaceWithDirectories(s) {
  for (const f of storedFiles(s)) {
    fs.rmSync(f);
    fs.mkdirSync(f);
  }
}

// filesHolding(token) -> every file of the fixture tree whose content holds the token.
function filesHolding(token) {
  return fs.readdirSync(FIXTURE_ROOT, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath || e.path, e.name))
    .filter((f) => fs.readFileSync(f, "utf8").includes(token));
}

function assertFailed(result, error) {
  assert.strictEqual(result.error, error);
  assert.ok(!result.ok, "a failed read is not ok");
  assert.ok(typeof result.message === "string" && result.message.length > 0, "a failed read says why");
}

caseBegin("state-round-trip", "bin/workflow/lib/driver-state.js");
test("a saved state is read back unchanged", () => {
  const { saveState, loadState } = load();
  const state = { phase: "review", issues: [12, 34], nested: { title: "日本語 \"q\" \\ \n x", flag: false, none: null }, attempts: "caller's own key" };
  saveState(sid, DRIVER, state);
  assert.deepStrictEqual(loadState(sid, DRIVER), { ok: true, data: state });
});
test("the last save wins and leaves no key of the earlier state", () => {
  const { saveState, loadState } = load();
  saveState(sid, DRIVER, { phase: "start", old: 1 });
  saveState(sid, DRIVER, { phase: "body" });
  assert.deepStrictEqual(loadState(sid, DRIVER).data, { phase: "body" });
});
test("a state saved in one process is read in another", () => {
  const { loadState, saveState } = load();
  inChild("saveState", sid, DRIVER, { phase: "from-child" });
  assert.deepStrictEqual(loadState(sid, DRIVER).data, { phase: "from-child" });
  saveState(sid, DRIVER, { phase: "from-parent" });
  assert.deepStrictEqual(inChild("loadState", sid, DRIVER).data, { phase: "from-parent" });
});
caseEnd();

caseBegin("state-absent", "bin/workflow/lib/driver-state.js");
test("a state never saved reads as not_found", () => {
  assertFailed(load().loadState(sid, DRIVER), "not_found");
});
test("counting an attempt does not make an unsaved state look saved", () => {
  const { countAttempt, loadState } = load();
  countAttempt(sid, DRIVER, "review", LIMIT);
  assertFailed(loadState(sid, DRIVER), "not_found");
});
caseEnd();

caseBegin("state-broken", "bin/workflow/lib/driver-state.js");
for (const [label, text] of [
  ["truncated JSON", "{\"phase\": \"rev"],
  ["an empty file", ""],
  ["a JSON array", "[]"],
  ["JSON null", "null"],
  ["a JSON string", "\"review\""],
  ["a JSON number", "1"],
]) {
  test(`${label} reads as malformed, never as an empty or absent state`, () => {
    const { saveState, loadState } = load();
    saveState(sid, DRIVER, { phase: "review" });
    for (const f of storedFiles(sid)) fs.writeFileSync(f, text);
    assertFailed(loadState(sid, DRIVER), "malformed");
  });
}
test("a state path that exists but cannot be read as a file is unreadable", () => {
  const { saveState, loadState } = load();
  saveState(sid, DRIVER, { phase: "review" });
  replaceWithDirectories(sid);
  assertFailed(loadState(sid, DRIVER), "unreadable");
});
caseEnd();

caseBegin("attempt-count", "bin/workflow/lib/driver-state.js");
test("the count starts at 1, is allowed at the limit and exceeds it one later", () => {
  const { countAttempt } = load();
  const results = [1, 2, 3].map(() => countAttempt(sid, DRIVER, "review", LIMIT));
  assert.deepStrictEqual(results, [{ count: 1, exceeded: false }, { count: 2, exceeded: false }, { count: 3, exceeded: true }]);
});
test("each item, driver and session has its own count", () => {
  const { countAttempt } = load();
  countAttempt(sid, DRIVER, "review", LIMIT);
  countAttempt(sid, DRIVER, "review", LIMIT);
  assert.strictEqual(countAttempt(sid, DRIVER, "survey", LIMIT).count, 1, "another item");
  assert.strictEqual(countAttempt(sid, "clarify-intent", "review", LIMIT).count, 1, "another driver");
  assert.strictEqual(countAttempt(`${sid}-other`, DRIVER, "review", LIMIT).count, 1, "another session");
  assert.strictEqual(countAttempt(sid, DRIVER, "review", LIMIT).count, 3, "the first count went on");
});
test("the count goes on across processes", () => {
  const { countAttempt } = load();
  assert.strictEqual(inChild("countAttempt", sid, DRIVER, "review", LIMIT).count, 1);
  assert.strictEqual(countAttempt(sid, DRIVER, "review", LIMIT).count, 2);
  assert.deepStrictEqual(inChild("countAttempt", sid, DRIVER, "review", LIMIT), { count: 3, exceeded: true });
});
test("saving the state and counting an attempt do not overwrite each other", () => {
  const { countAttempt, loadState, saveState } = load();
  saveState(sid, DRIVER, { phase: "review" });
  countAttempt(sid, DRIVER, "review", LIMIT);
  assert.deepStrictEqual(loadState(sid, DRIVER).data, { phase: "review" });
  saveState(sid, DRIVER, { phase: "gate" });
  assert.strictEqual(countAttempt(sid, DRIVER, "review", LIMIT).count, 2);
});
for (const [label, text] of [["truncated JSON", "{\"review\": "], ["a JSON array", "[]"]]) {
  test(`stored counts broken into ${label} are refused instead of starting over at 1`, () => {
    const { countAttempt } = load();
    countAttempt(sid, DRIVER, "review", LIMIT);
    for (const f of storedFiles(sid)) fs.writeFileSync(f, text);
    assert.throws(() => countAttempt(sid, DRIVER, "review", LIMIT));
  });
}
caseEnd();

caseBegin("state-separation", "bin/workflow/lib/driver-state.js");
test("sessions and drivers do not see each other's state", () => {
  const { loadState, saveState } = load();
  saveState(sid, DRIVER, { owner: "first" });
  assertFailed(loadState(sid, "clarify-intent"), "not_found");
  assertFailed(loadState(`${sid}-other`, DRIVER), "not_found");
  saveState(sid, "clarify-intent", { owner: "second driver" });
  saveState(`${sid}-other`, DRIVER, { owner: "second session" });
  assert.deepStrictEqual(loadState(sid, DRIVER).data, { owner: "first" });
  assert.deepStrictEqual(loadState(sid, "clarify-intent").data, { owner: "second driver" });
  assert.deepStrictEqual(loadState(`${sid}-other`, DRIVER).data, { owner: "second session" });
});
caseEnd();

caseBegin("stored-in-control-dir", "bin/workflow/lib/driver-state.js");
test("states and counts are written only inside <sid>.control/", () => {
  const { countAttempt, saveState } = load();
  const token = `token-${sid}`;
  saveState(sid, DRIVER, { token });
  countAttempt(sid, DRIVER, token, LIMIT);
  const holders = filesHolding(token);
  assert.ok(holders.length > 0, "the state was stored somewhere");
  for (const f of holders) assert.strictEqual(path.dirname(f), controlDir(sid));
});
for (const bad of ["", ".", "..", "../escaped", "../../escaped", "a/b", "a\\b", "..\\..\\escaped"]) {
  test(`${JSON.stringify(bad)} is refused as a session id and as a driver name, and writes nothing`, () => {
    const { countAttempt, loadState, saveState } = load();
    const token = `refused-${sid}`;
    for (const [s, d] of [[bad, DRIVER], [sid, bad]]) {
      assert.throws(() => saveState(s, d, { token }), `saveState(${JSON.stringify(s)}, ${JSON.stringify(d)})`);
      assert.throws(() => countAttempt(s, d, token, LIMIT), `countAttempt(${JSON.stringify(s)}, ${JSON.stringify(d)})`);
      assert.throws(() => loadState(s, d), `loadState(${JSON.stringify(s)}, ${JSON.stringify(d)})`);
    }
    assert.deepStrictEqual(filesHolding(token), []);
  });
}
caseEnd();

caseBegin("save-failure-is-visible", "bin/workflow/lib/driver-state.js");
test("a control directory that cannot be created makes the save and the count throw", () => {
  const { countAttempt, saveState } = load();
  fs.writeFileSync(controlDir(sid), "not a directory");
  assert.throws(() => saveState(sid, DRIVER, { phase: "review" }));
  assert.throws(() => countAttempt(sid, DRIVER, "review", LIMIT));
});
test("a state file that cannot be replaced makes the save throw", () => {
  const { saveState } = load();
  saveState(sid, DRIVER, { phase: "review" });
  replaceWithDirectories(sid);
  assert.throws(() => saveState(sid, DRIVER, { phase: "gate" }));
});
caseEnd();

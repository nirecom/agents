"use strict";
// tests/hooks/unit-review-tests-control-markers.js
// Tests: hooks/workflow-state/state-io/review-tests-markers.js
// Tags: scope:common, TL2, review-tests, control-markers, wsid-pointer, session-id-resolution, path-traversal
// Calls the module in-process on real files: the control dir and plans dir are pinned to a temp
// root, cwd is a temp non-repo dir, and the ambient wsid is driven by its WORKTREE_NOTES.md.
// TL3 gap: whether the wrapper and the review-tests handler use these markers in a live session.

const { isolate } = require("../lib/harness");
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SUITE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "rt-markers-"));
const ORIG_CWD = process.cwd();
const ENV_KEYS = ["AGENTS_MAIN_ROOT", "GIT_CEILING_DIRECTORIES", "GIT_DIR", "GIT_WORK_TREE"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
fs.mkdirSync(path.join(SUITE_ROOT, "empty-main-root"));
process.env.AGENTS_MAIN_ROOT = path.join(SUITE_ROOT, "empty-main-root");
process.env.GIT_CEILING_DIRECTORIES = os.tmpdir();
delete process.env.GIT_DIR;
delete process.env.GIT_WORK_TREE;

const M = require("../../hooks/workflow-state/state-io/review-tests-markers");

const CC = "cc-sid-1";
let restore;
let cwdDir;

beforeEach(() => {
  restore = isolate();
  cwdDir = fs.mkdtempSync(path.join(SUITE_ROOT, "cwd-"));
  process.chdir(cwdDir);
});
afterEach(() => {
  process.chdir(ORIG_CWD);
  restore();
});
after(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  fs.rmSync(SUITE_ROOT, { recursive: true, force: true });
});

const plansDir = () => process.env.WORKFLOW_PLANS_DIR;
const stateDir = () => process.env.WORKFLOW_STATE_DIR;
const controlDir = (sid) => path.join(stateDir(), `${sid}.control`);
const writeControl = (sid, name, text) => fs.writeFileSync(M.controlMarkerPath(sid, name, { forWrite: true }), text);
const writePointer = (text) => writeControl(CC, M.WSID_POINTER, text);
const writeContext = (wsid, text) => fs.writeFileSync(path.join(plansDir(), `${wsid}-context.md`), text);
const setAmbient = (wsid) => fs.writeFileSync(path.join(cwdDir, "WORKTREE_NOTES.md"), `Session-ID: ${wsid}\n`);
const exists = (sid, name) => fs.existsSync(path.join(controlDir(sid), name));

test("record -> read round trip: rc, fp and sid; no .tmp left; a second write overwrites", () => {
  M.recordReviewTestsUnreviewed(CC, { origin: "scope-full:no-record", fingerprint: "fp-1" });
  const got = M.readControlMarker(CC, M.UNREVIEWED_MARKER);
  assert.strictEqual(got.rc, "scope-full:no-record");
  assert.strictEqual(got.fp, "fp-1");
  assert.strictEqual(got.sid, CC);
  assert.strictEqual(typeof got.mtimeMs, "number");
  assert.deepStrictEqual(fs.readdirSync(controlDir(CC)), [M.UNREVIEWED_MARKER]);
  // #2929: the assemble's exit 21 writes over-limit:<scope>; the round trip carries it unchanged.
  M.recordReviewTestsUnreviewed(CC, { origin: "over-limit:delta", fingerprint: "fp-2" });
  const again = M.readControlMarker(CC, M.UNREVIEWED_MARKER);
  assert.deepStrictEqual([again.rc, again.fp], ["over-limit:delta", "fp-2"]);
  assert.deepStrictEqual(fs.readdirSync(controlDir(CC)), [M.UNREVIEWED_MARKER]);
});

test("readControlMarker returns null when no candidate holds the marker", () => {
  assert.strictEqual(M.readControlMarker(CC, M.TERMINAL_MARKER), null);
  M.recordReviewTestsUnreviewed(CC, { origin: "o", fingerprint: "f" });
  assert.strictEqual(M.readControlMarker(CC, M.TERMINAL_MARKER), null);
});

test("reviewControlSids: pointer first, then the CC sid; duplicates and invalid pointers dropped", () => {
  assert.deepStrictEqual(M.reviewControlSids(CC), [CC]);
  writePointer("wsid-ptr\nignored-second-line\n");
  assert.deepStrictEqual(M.reviewControlSids(CC), ["wsid-ptr", CC]);
  writePointer(`${CC}\n`);
  assert.deepStrictEqual(M.reviewControlSids(CC), [CC]);
  for (const bad of ["../x\n", "a/b\n", "a.b\n", "\n"]) {
    writePointer(bad);
    assert.deepStrictEqual(M.reviewControlSids(CC), [CC], `pointer ${JSON.stringify(bad)}`);
  }
});

test("wsidOwnedBy: only an exact session-id line counts", () => {
  assert.strictEqual(M.wsidOwnedBy("wsid-none", CC), false);
  writeContext("wsid-own", `# ctx\n  session-id: ${CC}  \r\nother: x\n`);
  assert.strictEqual(M.wsidOwnedBy("wsid-own", CC), true);
  writeContext("wsid-long", `session-id: ${CC}-extra\n`);
  assert.strictEqual(M.wsidOwnedBy("wsid-long", CC), false);
  writeContext("wsid-quoted", `> was session-id: ${CC}\nnote: "session-id: ${CC}"\n`);
  assert.strictEqual(M.wsidOwnedBy("wsid-quoted", CC), false);
});

test("reviewControlSids: an owned ambient wsid is a candidate, a foreign one is not", () => {
  setAmbient("wsid-amb");
  writeContext("wsid-amb", "session-id: someone-else\n");
  assert.deepStrictEqual(M.reviewControlSids(CC), [CC]);
  writeContext("wsid-amb", `session-id: ${CC}\n`);
  assert.deepStrictEqual(M.reviewControlSids(CC), ["wsid-amb", CC]);
  writePointer("wsid-ptr\n");
  assert.deepStrictEqual(M.reviewControlSids(CC), ["wsid-ptr", "wsid-amb", CC]);
});

test("readControlMarker judges only the first candidate in trust order that holds the marker", () => {
  writePointer("wsid-ptr\n");
  writeControl(CC, M.TERMINAL_MARKER, "0\nfp-cc\n");
  assert.strictEqual(M.readControlMarker(CC, M.TERMINAL_MARKER).sid, CC);
  writeControl("wsid-ptr", M.TERMINAL_MARKER, "3\nfp-ptr\n");
  const got = M.readControlMarker(CC, M.TERMINAL_MARKER);
  assert.deepStrictEqual([got.sid, got.rc, got.fp], ["wsid-ptr", "3", "fp-ptr"]);
});

test("clear functions: unreviewed-only vs every evidence marker on every candidate; pointer kept", () => {
  writePointer("wsid-ptr\n");
  const all = [M.TERMINAL_MARKER, M.CONTINUING_MARKER, M.UNREVIEWED_MARKER];
  for (const sid of ["wsid-ptr", CC]) for (const name of all) writeControl(sid, name, "0\nfp\n");
  M.clearReviewTestsUnreviewed(CC);
  for (const sid of ["wsid-ptr", CC]) {
    assert.deepStrictEqual(all.map((n) => exists(sid, n)), [true, true, false], sid);
  }
  M.clearReviewTestsTerminalMarker(CC);
  for (const sid of ["wsid-ptr", CC]) {
    assert.deepStrictEqual(all.map((n) => exists(sid, n)), [false, false, false], sid);
  }
  assert.strictEqual(exists(CC, M.WSID_POINTER), true);
  M.clearReviewTestsTerminalMarker(CC);
  assert.strictEqual(exists(CC, M.WSID_POINTER), true);
});

test("path traversal in a session id throws and writes nothing", () => {
  for (const bad of ["../escape", "a/b", "a\\b", "", "a.b"]) {
    assert.throws(() => M.controlMarkerPath(bad, M.UNREVIEWED_MARKER), /Invalid sessionId/, JSON.stringify(bad));
    assert.throws(() => M.recordReviewTestsUnreviewed(bad, { origin: "o", fingerprint: "f" }), /Invalid sessionId/);
  }
  assert.deepStrictEqual(fs.readdirSync(stateDir()), []);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(stateDir())).sort(), ["plans", "workflow-state"]);
});

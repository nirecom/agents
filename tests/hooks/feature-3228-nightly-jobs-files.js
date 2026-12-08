"use strict";
// Tests: hooks/lib/nightly-jobs-files.js
// Tags: TL2, scope:issue-specific, issue-3228, nightly-jobs, install-marker, job-log, msys-path
// #3228 reopen D4: the nightly runner's files under resolveLogDir() (AGENTS_STATE_DIR/logs): the job log
// nightly-jobs.jsonl with rotated .1 .. .DEFAULT_MAX_ROTATED, and the install marker nightly-install.json.
// Each case points AGENTS_STATE_DIR at its own temp dir, so the real ~/.agents/logs is never touched.
// TL3 gap: bin/nightly-jobs and the scheduler installers driving these helpers on a real host.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const N = require("../../hooks/lib/nightly-jobs-files");
const { DEFAULT_MAX_ROTATED } = require("../../hooks/lib/jsonl-rotating-log");

const restore = isolate();
const SAVED_STATE = process.env.AGENTS_STATE_DIR;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-files-"));
after(() => {
  if (SAVED_STATE === undefined) delete process.env.AGENTS_STATE_DIR;
  else process.env.AGENTS_STATE_DIR = SAVED_STATE;
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});
let n = 0;

// freshState(mkLogs) -> a new AGENTS_STATE_DIR (set in process.env) and its logs dir path.
function freshState(mkLogs = true) {
  const state = path.join(TMP, `state-${++n}`);
  fs.mkdirSync(state);
  const logs = path.join(state, "logs");
  if (mkLogs) fs.mkdirSync(logs);
  process.env.AGENTS_STATE_DIR = state;
  return logs;
}
const touch = (dir, name) => fs.writeFileSync(path.join(dir, name), "{}\n");

caseBegin("paths", "hooks/lib/nightly-jobs-files.js");
test("3228 D4: the file names are nightly-jobs.jsonl and nightly-install.json", () => {
  assert.deepStrictEqual([N.LOG_NAME, N.MARKER_NAME], ["nightly-jobs.jsonl", "nightly-install.json"]);
});
test("3228 D4: logPath/markerPath sit under AGENTS_STATE_DIR/logs", () => {
  const logs = freshState();
  assert.strictEqual(N.logPath(), path.join(logs, "nightly-jobs.jsonl"));
  assert.strictEqual(N.markerPath(), path.join(logs, "nightly-install.json"));
});
// todo: resolveLogDir() path.join()s "/c/..." into "\c\..." before toWindowsPath() sees it, so this fails on win32.
const MSYS_OPTS = process.platform !== "win32" ? { skip: "win32 only" } : { todo: "source defect: MSYS AGENTS_STATE_DIR is joined before toWindowsPath" };
test("3228 D4: an MSYS-style /c/... AGENTS_STATE_DIR is normalized on win32", MSYS_OPTS, () => {
  const logs = freshState();
  const state = path.dirname(logs);
  const msys = `/${state[0].toLowerCase()}${state.slice(2).replace(/\\/g, "/")}`;
  process.env.AGENTS_STATE_DIR = msys;
  assert.strictEqual(N.logPath().toLowerCase(), path.join(logs, "nightly-jobs.jsonl").toLowerCase());
  touch(logs, "nightly-jobs.jsonl");
  assert.strictEqual(N.logExists(), true);
  N.writeMarker({ scheduler: "schtasks", node: "C:/node.exe" });
  assert.ok(fs.existsSync(path.join(logs, "nightly-install.json")));
});
caseEnd();

caseBegin("log-exists", "hooks/lib/nightly-jobs-files.js");
test("3228 D4: logExists is false for an empty logs dir and for a missing one", () => {
  freshState();
  assert.strictEqual(N.logExists(), false);
  freshState(false);
  assert.strictEqual(N.logExists(), false);
});
test("3228 D4: logExists is true when only the live log exists", () => {
  touch(freshState(), "nightly-jobs.jsonl");
  assert.strictEqual(N.logExists(), true);
});
test("3228 D4: logExists is true when only a rotated .1 exists", () => {
  touch(freshState(), "nightly-jobs.jsonl.1");
  assert.strictEqual(N.logExists(), true);
});
test(`3228 D4: logExists is true when only the oldest rotated .${DEFAULT_MAX_ROTATED} exists`, () => {
  touch(freshState(), `nightly-jobs.jsonl.${DEFAULT_MAX_ROTATED}`);
  assert.strictEqual(N.logExists(), true);
});
test(`3228 D4: a generation past the cap (.${DEFAULT_MAX_ROTATED + 1}) alone does not count`, () => {
  touch(freshState(), `nightly-jobs.jsonl.${DEFAULT_MAX_ROTATED + 1}`);
  assert.strictEqual(N.logExists(), false);
});
test("3228 D4: the marker alone does not make logExists true", () => {
  touch(freshState(), "nightly-install.json");
  assert.strictEqual(N.logExists(), false);
});
caseEnd();

caseBegin("write-marker", "hooks/lib/nightly-jobs-files.js");
test("3228 D4: writeMarker creates a missing logs dir and writes one JSON line {ts, scheduler, node}", () => {
  const logs = freshState(false);
  assert.strictEqual(N.markerExists(), false);
  const before = Date.now();
  N.writeMarker({ scheduler: "cron", node: "/usr/bin/node" });
  const text = fs.readFileSync(path.join(logs, "nightly-install.json"), "utf8");
  assert.ok(text.endsWith("\n") && text.split("\n").length === 2, JSON.stringify(text));
  const row = JSON.parse(text);
  assert.deepStrictEqual(Object.keys(row), ["ts", "scheduler", "node"]);
  assert.deepStrictEqual([row.scheduler, row.node], ["cron", "/usr/bin/node"]);
  assert.strictEqual(new Date(row.ts).toISOString(), row.ts);
  assert.ok(Date.parse(row.ts) >= before - 1000 && Date.parse(row.ts) <= Date.now() + 1000, row.ts);
  assert.strictEqual(N.markerExists(), true);
});
test("3228 D4: writeMarker leaves no .tmp file behind", () => {
  const logs = freshState();
  N.writeMarker({ scheduler: "cron", node: "node" });
  assert.deepStrictEqual(fs.readdirSync(logs), ["nightly-install.json"]);
});
test("3228 D4: writeMarker replaces an existing marker", () => {
  const logs = freshState();
  N.writeMarker({ scheduler: "cron", node: "old-node" });
  N.writeMarker({ scheduler: "schtasks", node: "new-node" });
  const row = JSON.parse(fs.readFileSync(path.join(logs, "nightly-install.json"), "utf8"));
  assert.deepStrictEqual([row.scheduler, row.node], ["schtasks", "new-node"]);
  assert.deepStrictEqual(fs.readdirSync(logs), ["nightly-install.json"]);
});
test("3228 D4: writeMarker throws when the logs dir path is a regular file", () => {
  const logs = freshState(false);
  fs.writeFileSync(logs, "not a dir");
  assert.throws(() => N.writeMarker({ scheduler: "cron", node: "node" }));
  assert.strictEqual(fs.statSync(logs).isFile(), true);
  assert.strictEqual(N.markerExists(), false);
});
caseEnd();

caseBegin("clear-marker", "hooks/lib/nightly-jobs-files.js");
test("3228 D4: clearMarker removes the marker and leaves the job log", () => {
  const logs = freshState();
  touch(logs, "nightly-jobs.jsonl");
  N.writeMarker({ scheduler: "cron", node: "node" });
  N.clearMarker();
  assert.strictEqual(N.markerExists(), false);
  assert.strictEqual(N.logExists(), true);
});
test("3228 D4: clearMarker on an absent marker or a missing logs dir does not throw", () => {
  freshState();
  N.clearMarker();
  N.clearMarker();
  freshState(false);
  assert.doesNotThrow(() => N.clearMarker());
  assert.strictEqual(N.markerExists(), false);
});
caseEnd();

"use strict";
// Tests: hooks/lib/cron-jobs/files.js
// Tags: TL2, scope:issue-specific, issue-3228, issue-3383, cron-jobs, install-marker, job-log, msys-path
// #3228 reopen D4, renamed by #3383: the cron jobs runner's files under resolveLogDir() (AGENTS_STATE_DIR/logs): the job
// log cron-jobs.jsonl with rotated .1 .. .DEFAULT_MAX_ROTATED, and the install marker cron-jobs-install.json.
// Each case points AGENTS_STATE_DIR, HOME and USERPROFILE at its own temp dir, so the real ~/.agents is never touched.
// TL3 gap: bin/cron-jobs and the scheduler installers driving these helpers on a real host.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// load(): a module that does not exist yet fails each case with the load error, not the whole file.
const N = require("../lib/pm-state-fixture").load("hooks/lib/cron-jobs/files.js");
const { DEFAULT_MAX_ROTATED } = require("../../hooks/lib/jsonl-rotating-log");

const restore = isolate();
const PINS = ["AGENTS_STATE_DIR", "HOME", "USERPROFILE"];
const SAVED = PINS.map((k) => process.env[k]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cron-jobs-files-"));
process.env.HOME = path.join(TMP, "home");
process.env.USERPROFILE = path.join(TMP, "home");
after(() => {
  PINS.forEach((k, i) => { if (SAVED[i] === undefined) delete process.env[k]; else process.env[k] = SAVED[i]; });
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
// marker(over) -> what a registration hands to writeMarker, v and ts included (#3383: the caller sets them).
const marker = (over) => Object.assign({ v: 1, ts: "2026-01-10T08:00:00.000Z", scheduler: "crontab", name: "cron-jobs", times: ["3:00", "15:00"], node: "/usr/bin/node", bash: "/usr/bin/bash", root: "/srv/agents", repo: "o/r" }, over);

caseBegin("paths", "hooks/lib/cron-jobs/files.js");
test("3228 D4: the file names are cron-jobs.jsonl and cron-jobs-install.json", () => {
  freshState();
  assert.deepStrictEqual([path.basename(N.logPath()), path.basename(N.markerPath())], ["cron-jobs.jsonl", "cron-jobs-install.json"]);
});
test("3228 D4: logPath/markerPath sit under AGENTS_STATE_DIR/logs", () => {
  const logs = freshState();
  assert.strictEqual(N.logPath(), path.join(logs, "cron-jobs.jsonl"));
  assert.strictEqual(N.markerPath(), path.join(logs, "cron-jobs-install.json"));
});
const MSYS_OPTS = process.platform !== "win32" ? { skip: "win32 only" } : {};
test("3228 D4: an MSYS-style /c/... AGENTS_STATE_DIR is normalized on win32", MSYS_OPTS, () => {
  const logs = freshState();
  const state = path.dirname(logs);
  const msys = `/${state[0].toLowerCase()}${state.slice(2).replace(/\\/g, "/")}`;
  process.env.AGENTS_STATE_DIR = msys;
  assert.strictEqual(N.logPath().toLowerCase(), path.join(logs, "cron-jobs.jsonl").toLowerCase());
  touch(logs, "cron-jobs.jsonl");
  assert.strictEqual(N.logExists(), true);
  N.writeMarker(marker({ scheduler: "task-scheduler", node: "C:/node.exe" }));
  assert.ok(fs.existsSync(path.join(logs, "cron-jobs-install.json")));
});
caseEnd();

caseBegin("log-exists", "hooks/lib/cron-jobs/files.js");
test("3228 D4: logExists is false for an empty logs dir and for a missing one", () => {
  freshState();
  assert.strictEqual(N.logExists(), false);
  freshState(false);
  assert.strictEqual(N.logExists(), false);
});
test("3228 D4: logExists is true when only the live log exists", () => {
  touch(freshState(), "cron-jobs.jsonl");
  assert.strictEqual(N.logExists(), true);
});
test("3228 D4: logExists is true when only a rotated .1 exists", () => {
  touch(freshState(), "cron-jobs.jsonl.1");
  assert.strictEqual(N.logExists(), true);
});
test(`3228 D4: logExists is true when only the oldest rotated .${DEFAULT_MAX_ROTATED} exists`, () => {
  touch(freshState(), `cron-jobs.jsonl.${DEFAULT_MAX_ROTATED}`);
  assert.strictEqual(N.logExists(), true);
});
test(`3228 D4: a generation past the cap (.${DEFAULT_MAX_ROTATED + 1}) alone does not count`, () => {
  touch(freshState(), `cron-jobs.jsonl.${DEFAULT_MAX_ROTATED + 1}`);
  assert.strictEqual(N.logExists(), false);
});
test("3228 D4: the marker alone does not make logExists true", () => {
  touch(freshState(), "cron-jobs-install.json");
  assert.strictEqual(N.logExists(), false);
});
caseEnd();

caseBegin("write-marker", "hooks/lib/cron-jobs/files.js");
test("3228 D4: writeMarker creates a missing logs dir and writes the given fields as one JSON line", () => {
  const logs = freshState(false);
  assert.strictEqual(N.markerExists(), false);
  N.writeMarker(marker());
  const text = fs.readFileSync(path.join(logs, "cron-jobs-install.json"), "utf8");
  assert.ok(text.endsWith("\n") && text.split("\n").length === 2, JSON.stringify(text));
  assert.deepStrictEqual(JSON.parse(text), marker());
  assert.strictEqual(N.markerExists(), true);
});
test("3228 D4: writeMarker leaves no .tmp file behind", () => {
  const logs = freshState();
  N.writeMarker(marker());
  assert.deepStrictEqual(fs.readdirSync(logs), ["cron-jobs-install.json"]);
});
test("3228 D4: writeMarker replaces an existing marker", () => {
  const logs = freshState();
  N.writeMarker(marker({ node: "old-node" }));
  N.writeMarker(marker({ scheduler: "task-scheduler", node: "new-node" }));
  const row = JSON.parse(fs.readFileSync(path.join(logs, "cron-jobs-install.json"), "utf8"));
  assert.deepStrictEqual([row.scheduler, row.node], ["task-scheduler", "new-node"]);
  assert.deepStrictEqual(fs.readdirSync(logs), ["cron-jobs-install.json"]);
});
test("3228 D4: writeMarker throws when the logs dir path is a regular file", () => {
  const logs = freshState(false);
  fs.writeFileSync(logs, "not a dir");
  const { writeMarker } = N;
  assert.strictEqual(typeof writeMarker, "function");
  assert.throws(() => writeMarker(marker()));
  assert.strictEqual(fs.statSync(logs).isFile(), true);
  assert.strictEqual(N.markerExists(), false);
});
caseEnd();

caseBegin("clear-marker", "hooks/lib/cron-jobs/files.js");
test("3228 D4: clearMarker removes the marker and leaves the job log", () => {
  const logs = freshState();
  touch(logs, "cron-jobs.jsonl");
  N.writeMarker(marker());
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

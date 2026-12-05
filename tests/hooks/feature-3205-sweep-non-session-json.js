#!/usr/bin/env node
// tests/hooks/feature-3205-sweep-non-session-json.js
// Tests: hooks/workflow-state/state-io/zombie-cleanup.js, hooks/workflow-state/state-io/state-shape.js
// Tags: TL2, hooks, workflow-state, zombie-cleanup, state-retention, pm-session, regression-3205, scope:issue-specific, pwsh-not-required
// #3205: the SessionStart sweep deletes a `<stem>.json` only when its raw parse has the session state shape
// (string session_id, plus an events array or a steps object). A persistent record in the state root
// (pm-id-migration.json, tracker-pm-field-kept.json) or any other shape is kept, whatever its mtime.
// TL3 gap: the real SessionStart call (hooks/session-start.js cleanupZombies(7)) on a real home; the sweep is
// called in-process and in a child with a temp HOME. Mitigation: bin/check-verification-gate.sh category hook-registration.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test } = require("node:test");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3205s-"));
process.chdir(SCRATCH);
process.on("exit", () => {
  process.chdir(os.tmpdir());
  restore();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

const ROOT = path.join(__dirname, "..", "..");
const WF = process.env.WORKFLOW_STATE_DIR;
const ZC = require("../../hooks/workflow-state/state-io/zombie-cleanup");
const SIO = require("../../hooks/workflow-state/state-io");
const pmRecord = require("../../hooks/lib/temporary-migrations/pm-id-split/record");
const pmFieldKept = require("../../bin/lib/tracker-fields/pm-field-kept");
// state-shape.js is new in #3205: a missing module fails only the case that calls the predicate.
let SHAPE = null;
let shapeError = null;
try { SHAPE = require("../../hooks/workflow-state/state-io/state-shape"); } catch (e) { shapeError = String(e && e.message).split("\n")[0]; }

const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };
// check(name, ok, detail) — one node:test test over a verdict computed now (the cases share the state root).
function check(name, ok, detail) {
  const why = typeof detail === "string" ? detail : show(detail);
  test(name, () => { if (!ok) assert.fail(why); });
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const backdate = (p, days) => { const t = (Date.now() - days * DAY) / 1000; fs.utimesSync(p, t, t); };
const bytes = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null);
const RECORDS = ["pm-id-migration.json", "tracker-pm-field-kept.json"];
// writeRecords() — both records through their real writers into listStateRoots()[0] (the pinned WF).
function writeRecords() {
  pmRecord.write({ local_done_at: ago(61), notes_done_at: ago(61) });
  pmFieldKept.recordKept("o/1");
  for (const name of RECORDS) backdate(path.join(WF, name), 60);
}
const v1 = (id) => ({ version: 1, session_id: id, created_at: ago(60), steps: {} });
const v5 = (id) => ({ version: 5, session_id: id, created_at: ago(60), session_start_context: { cwd: null, git_branch: null, transcript_path: null }, deliverable_type: "wf-code", events: [] });
// The predicate's boundary: no session_id, a version only, an array, null, a numeric session_id, and a string
// session_id whose steps is null (typeof null is "object") with no events.
const BOUNDARY = [
  ["b-empty.json", "{}"], ["b-version-only.json", '{"version":1}'], ["b-array.json", "[]"], ["b-null.json", "null"],
  ["b-numeric-sid.json", JSON.stringify({ version: 5, session_id: 42, created_at: ago(60), events: [] })],
  ["b-steps-null.json", JSON.stringify({ session_id: "b-steps-null", created_at: ago(60), steps: null })],
];
function sweep() {
  try { ZC.cleanupZombies(7); return null; } catch (e) { return String(e && e.message); }
}

caseBegin("persistent-records-survive-sweep", "hooks/workflow-state/state-io/zombie-cleanup.js");
{
  writeRecords();
  const before = RECORDS.map((n) => bytes(path.join(WF, n)));
  const threw = [sweep(), sweep()];
  const after = RECORDS.map((n) => bytes(path.join(WF, n)));
  check("C1: two sweeps do not throw", threw.every((t) => t === null), threw);
  for (const [i, name] of RECORDS.entries()) {
    check(`C1: ${name} (60-day mtime) survives the sweep with its bytes unchanged`, after[i] !== null && after[i] === before[i], `before=${show(before[i])} after=${show(after[i])}`);
  }
  check("C1: pm-id-migration.json still carries done_at", Boolean(after[0] && JSON.parse(after[0]).done_at), after[0]);
  check("C1: tracker-pm-field-kept.json still carries the kept board", Boolean(after[1] && JSON.parse(after[1]).boards && JSON.parse(after[1]).boards["o/1"]), after[1]);
}
caseEnd();

caseBegin("expired-session-states-removed", "hooks/workflow-state/state-io/zombie-cleanup.js");
{
  fs.writeFileSync(path.join(WF, "c2-v1.json"), JSON.stringify(v1("c2-v1")));
  fs.writeFileSync(path.join(WF, "c2-v5.json"), JSON.stringify(v5("c2-v5")));
  const threw = sweep();
  check("C2: the sweep does not throw", threw === null, threw);
  check("C2: an expired v1 state (session_id + steps) is removed", !fs.existsSync(path.join(WF, "c2-v1.json")), "c2-v1.json kept");
  check("C2: an expired v5 state (session_id + events) is removed", !fs.existsSync(path.join(WF, "c2-v5.json")), "c2-v5.json kept");
}
caseEnd();

caseBegin("initial-state-has-session-shape", "hooks/workflow-state/state-io/state-shape.js");
{
  const sid = "c3-initial";
  const p = path.join(WF, `${sid}.json`);
  SIO.writeState(sid, SIO.createInitialState(sid));
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  const shapeOf = (v) => (SHAPE && typeof SHAPE.isSessionStateShape === "function" ? SHAPE.isSessionStateShape(v) : `state-shape.js unavailable: ${shapeError}`);
  check("C3: a state written by writeState(createInitialState) has the session state shape", shapeOf(raw) === true, show(shapeOf(raw)));
  const VERDICTS = [
    ["v1 with steps", v1("x"), true], ["v5 with events", v5("x"), true], ["steps as an array", { session_id: "x", steps: [] }, false],
    ["no events and no steps", { session_id: "x" }, false], ["events not an array", { session_id: "x", events: {} }, false],
  ].concat(BOUNDARY.map(([name, body]) => [name, JSON.parse(body), false]));
  for (const [label, value, want] of VERDICTS) check(`C3: isSessionStateShape(${label}) is ${want}`, shapeOf(value) === want, show(shapeOf(value)));
  sweep();
  check("C3: the fresh state survives the sweep", fs.existsSync(p), `${sid}.json removed`);
  fs.writeFileSync(p, JSON.stringify(Object.assign(raw, { created_at: ago(60) })));
  sweep();
  check("C3: the same state with created_at 60 days ago is removed", !fs.existsSync(p), `${sid}.json kept`);
}
caseEnd();

caseBegin("non-session-shapes-kept", "hooks/workflow-state/state-io/zombie-cleanup.js");
{
  for (const [name, body] of BOUNDARY) { fs.writeFileSync(path.join(WF, name), body); backdate(path.join(WF, name), 60); }
  const threw = sweep();
  check("C4: the sweep does not throw", threw === null, threw);
  for (const [name, body] of BOUNDARY) {
    check(`C4: ${name} (${body.slice(0, 40)}, 60-day mtime) is kept with its bytes unchanged`, bytes(path.join(WF, name)) === body, `now=${show(bytes(path.join(WF, name)))}`);
  }
}
caseEnd();

caseBegin("expired-state-with-other-session-id-removed", "hooks/workflow-state/state-io/zombie-cleanup.js");
{
  // adopt.js expects a copied state whose session_id names another session; the stem is not compared.
  fs.writeFileSync(path.join(WF, "c5-stem.json"), JSON.stringify(v5("c5-another-session")));
  sweep();
  check("C5: an expired state whose session_id differs from its stem is removed", !fs.existsSync(path.join(WF, "c5-stem.json")), "c5-stem.json kept");
}
caseEnd();

caseBegin("dotted-ownerless-json-still-reaped", "hooks/workflow-state/state-io/zombie-cleanup.js");
{
  // A dotted stem is not a sid: the owner rule applies and the body is never read (unchanged by #3205).
  fs.writeFileSync(path.join(WF, "c6-gone.some-record.json"), '{"version":1}');
  backdate(path.join(WF, "c6-gone.some-record.json"), 60);
  sweep();
  check("C6: an ownerless dotted .json with a 60-day mtime is still removed", !fs.existsSync(path.join(WF, "c6-gone.some-record.json")), "kept");
}
caseEnd();

caseBegin("legacy-root-keeps-non-session-json", "hooks/workflow-state/state-io/zombie-cleanup.js");
{
  // The legacy root is listed only without the WORKFLOW_STATE_DIR pin, so the sweep runs in a child with a temp
  // HOME. The records' writers write only to listStateRoots()[0]: their bytes are written in WF and copied.
  const { LEGACY_ROOT } = require("../../hooks/lib/temporary-migrations/state-dir-relocation/legacy");
  const home = path.join(SCRATCH, "home");
  const legacy = LEGACY_ROOT(home);
  fs.mkdirSync(legacy, { recursive: true });
  writeRecords();
  const keep = RECORDS.map((n) => [n, bytes(path.join(WF, n))]).concat(BOUNDARY);
  for (const [name, body] of keep) { fs.writeFileSync(path.join(legacy, name), body); backdate(path.join(legacy, name), 60); }
  fs.writeFileSync(path.join(legacy, "l-v1.json"), JSON.stringify(v1("l-v1")));
  fs.writeFileSync(path.join(legacy, "l-v5.json"), JSON.stringify(v5("l-v5")));
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home });
  delete env.WORKFLOW_STATE_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  const script = "const os=require('os');if(os.homedir()!==process.argv[1]){console.log('HOME-NOT-PINNED');process.exit(3)}" +
    "require(process.argv[2]).cleanupZombies(7);console.log('SWEPT')";
  const r = spawnSync(process.execPath, ["-e", script, home, path.join(ROOT, "hooks/workflow-state/state-io/zombie-cleanup")], { env, encoding: "utf8", timeout: 60000 });
  check("legacy: the child swept with the temp home", r.status === 0 && /SWEPT/.test(r.stdout), `exit=${r.status} ${r.stdout} ${String(r.stderr).slice(0, 200)}`);
  for (const [name, body] of keep) {
    check(`legacy: ${name} (60-day mtime) is kept with its bytes unchanged`, body !== null && bytes(path.join(legacy, name)) === body, `now=${show(bytes(path.join(legacy, name)))}`);
  }
  check("legacy: an expired v1 state is removed", !fs.existsSync(path.join(legacy, "l-v1.json")), "l-v1.json kept");
  check("legacy: an expired v5 state is removed", !fs.existsSync(path.join(legacy, "l-v5.json")), "l-v5.json kept");
}
caseEnd();

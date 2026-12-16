"use strict";
// #3280 change 5: case bodies for hooks/supervisor-trigger.js, driven from
// tests/hooks/feature-2699-supervisor-reason-conv-lang.js. The advisory leaves as
// hookSpecificOutput.additionalContext, once per alert state (key error|last_run_at|finding count,
// kept as lastKey in the supervisor-trigger-advisory.json control sidecar); the quiet layer writes nothing.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("../feature-2698-supervisor/fixture");
const SMC = require("../../lib/system-message-contract");

const HOOK = "hooks/supervisor-trigger.js";
const CAR = "supervisor-trigger-advisory.json";
const MARK = "[EM Supervisor] Alert mode";
let seq = 0;

function scene(root) {
  const dir = X.sceneDir(root, `f3280-trigger-${++seq}`);
  const sid = `f3280-trig-${process.pid}-${seq}`;
  return { dir, sid };
}
const alert = (lastRunAt, n, sev = "error") => ({ alert: { cumulative_severity: sev, last_run_at: lastRunAt,
  findings: Array.from({ length: n }, (_v, i) => ({ id: `f${i}`, severity: "error" })) } });
const post = (sid, id) => ({ session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: id,
  tool_input: { command: "ls" } });
// fire(s, id, lang) -> the advisory text this call emitted ("" when none), after the shape checks.
function fire(s, id, lang = "english") {
  const r = X.runHook(HOOK, s.dir, post(s.sid, id), lang);
  assert.strictEqual(r.status, 0, `supervisor-trigger exit ${r.status}: ${r.stderr}`);
  if (!r.json) return "";
  assert.strictEqual(r.json.additionalContext, undefined, `no top-level additionalContext: ${r.stdout}`);
  const h = r.json.hookSpecificOutput || {};
  return typeof h.additionalContext === "string" ? h.additionalContext : "";
}
const carPath = (s) => path.join(s.dir, `${s.sid}.control`, CAR);
const lastKey = (s) => { try { return JSON.parse(fs.readFileSync(carPath(s), "utf8")).lastKey; } catch (_e) { return undefined; } };
const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-01T00:05:00.000Z";

function outputShape(root) {
  const s = scene(root);
  X.seedSup(s.dir, s.sid, alert(T1, 2));
  const r = X.runHook(HOOK, s.dir, post(s.sid, "t1"), "japanese");
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.json, `an advisory is written: ${r.stdout}`);
  assert.strictEqual(r.json.additionalContext, undefined, "no top-level additionalContext");
  const h = r.json.hookSpecificOutput || {};
  assert.strictEqual(h.hookEventName, "PostToolUse", `hookSpecificOutput.hookEventName: ${r.stdout}`);
  assert.ok(String(h.additionalContext).includes(MARK), `the advisory sits in hookSpecificOutput: ${r.stdout}`);
  assert.strictEqual(SMC.countDirective(h.additionalContext), 0,
    `a main PostToolUse call carries no directive under japanese: ${h.additionalContext}`);
}

function suppressPerAlertState(root) {
  const s = scene(root);
  X.seedSup(s.dir, s.sid, alert(T1, 1));
  assert.ok(fire(s, "t1").includes(MARK), "the first call of an alert state emits");
  assert.strictEqual(lastKey(s), `error|${T1}|1`, "lastKey = error|last_run_at|finding count");
  assert.strictEqual(fire(s, "t2"), "", "the same alert state again: nothing");
  assert.strictEqual(fire(s, "t3"), "", "and again: nothing");
  X.seedSup(s.dir, s.sid, alert(T2, 1));
  assert.ok(fire(s, "t4").includes(MARK), "a new last_run_at emits again");
  assert.strictEqual(fire(s, "t5"), "", "then quiet");
  X.seedSup(s.dir, s.sid, alert(T2, 3));
  const n3 = fire(s, "t6");
  assert.ok(n3.includes(MARK) && n3.includes("3 finding"), `a new finding count emits again: ${n3}`);
  assert.strictEqual(lastKey(s), `error|${T2}|3`);
  X.seedSup(s.dir, s.sid, alert(T2, 3, "warning"));
  assert.strictEqual(fire(s, "t7"), "", "not error: nothing");
  assert.strictEqual(lastKey(s), undefined, "not error clears lastKey");
  X.seedSup(s.dir, s.sid, alert(T2, 3));
  assert.ok(fire(s, "t8").includes(MARK), "the next error episode with the old key emits once more");
}

function quietLayerWritesNothing(root) {
  const s = scene(root);
  X.seedSup(s.dir, s.sid, alert(T1, 1));
  const pause = X.lib("hooks/lib/next-step-pause-marker.js");
  X.nodeEval(s.dir, `require(${JSON.stringify(pause)}).writePauseMarker(process.argv[2], { reason: "f3280 quiet" });`, [s.sid]);
  assert.strictEqual(fire(s, "q1"), "", "paused: nothing");
  assert.strictEqual(lastKey(s), undefined, "paused: lastKey not written");
  X.nodeEval(s.dir, `require(${JSON.stringify(pause)}).removePauseMarker(process.argv[2]);`, [s.sid]);
  assert.ok(fire(s, "q2").includes(MARK), "after the pause ends the advisory comes once");
  assert.strictEqual(fire(s, "q3"), "", "then it is suppressed");
  const off = scene(root);
  X.seedSup(off.dir, off.sid, alert(T1, 1));
  fs.writeFileSync(path.join(off.dir, `${off.sid}.workflow-off`), "off");
  assert.strictEqual(fire(off, "o1"), "", "workflow-off: nothing");
  assert.strictEqual(lastKey(off), undefined, "workflow-off: lastKey not written");
}

function lockFailureEmits(root) {
  const s = scene(root);
  X.seedSup(s.dir, s.sid, alert(T1, 1));
  assert.ok(fire(s, "k1").includes(MARK), "fixture: the first call emits");
  const lock = `${carPath(s)}.lock`;
  fs.writeFileSync(lock, `${process.pid}.heldbytest`);
  try {
    assert.ok(fire(s, "k2").includes(MARK), "the suppression lock is held: emit (a duplicate is the smaller harm)");
  } finally { fs.rmSync(lock, { force: true }); }
}

function noDirectiveOnMainPostToolUse(root) {
  const s = scene(root);
  X.seedSup(s.dir, s.sid, alert(T1, 1));
  const first = fire(s, "p1", "japanese");
  assert.ok(first.includes(MARK), `fixture: the first call emits the advisory: ${first}`);
  assert.strictEqual(SMC.countDirective(first), 0, `the emitting call carries no directive: ${first}`);
  assert.strictEqual(fire(s, "p2", "japanese"), "", "the suppressed call writes nothing");
  const wrap = X.lib("hooks/lib/conv-lang-tool-call.js");
  for (const id of ["p1", "p2"]) {
    const out = X.nodeEval(s.dir, `
const input = { session_id: process.argv[2], hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: process.argv[3] };
process.stdout.write(require(${JSON.stringify(wrap)}).withConvLangForToolCall("LATER-HOOK", input));`, [s.sid, id], "japanese");
    assert.strictEqual(out, "LATER-HOOK", `a later hook of call ${id} adds no directive either: ${out}`);
  }
}

module.exports = { outputShape, suppressPerAlertState, quietLayerWritesNothing, lockFailureEmits, noDirectiveOnMainPostToolUse };

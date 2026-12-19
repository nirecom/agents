"use strict";
// Fault cases of ../feature-3170-b-reset-gate.js (#3193 D7): the RESET_FROM gate runs as a child process with
// ./preload.js under NODE_OPTIONS, so a judgment module fails to load or one of its functions throws. Every
// fault answers ask, and the ask text never carries the thrown message, a module path or a control character.
// Not a test on its own; the caller runs harness isolate() before requiring it.

const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const G = require("./fixture");

// NODE_OPTIONS treats a backslash as an escape, so the path is passed with "/".
const PRELOAD = path.join(__dirname, "preload.js").replace(/\\/g, "/");
const SECRET = "F3170-SECRET-7f3a at C:/private/fixture/secret-path.js";
const LEAKS = [SECRET, "F3170-SECRET", "fault-preload", "refused", "reason-block", "decide.js", "workflow-state/reentry", G.F.ROOT.replace(/\\/g, "/"), G.F.ROOT];
const CONTROL = /[\x00-\x09\x0b-\x1f\x7f]/; // eslint-disable-line no-control-regex -- the check is the purpose

let n = 0;
// gate(fault, reason) -> { decision, reason, stderr } — one PreToolUse call with the preload env `fault`.
function gate(fault, reason) {
  const sid = G.session(`fault-${++n}`, "detail-plan");
  const e = G.X.childEnv(G.E, G.E.CFG_OFF);
  e.WORKFLOW_SESSION_ID = sid;
  if (fault) {
    e.NODE_OPTIONS = `--require "${PRELOAD}"`;
    Object.assign(e, fault);
  }
  const cmd = `echo "<<WORKFLOW_RESET_FROM_outline: ${reason || "fault fixture reset"}>>"`;
  const body = JSON.stringify({ session_id: sid, cwd: G.E.REPO, hook_event_name: "PreToolUse", tool_name: "Bash",
    tool_input: { command: cmd }, tool_use_id: `toolu_fault_${n}` });
  const gatePath = path.join(G.F.ROOT, "hooks", "gate-reset-from-sentinel.js");
  const done = spawnSync(process.execPath, [gatePath], { input: body, env: e, cwd: G.E.REPO, encoding: "utf8", timeout: 30000 });
  assert.ok(!done.error && done.status === 0, `gate did not answer: status=${done.status} stderr=${done.stderr}`);
  const lines = String(done.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  const out = JSON.parse(lines[lines.length - 1]);
  const h = out.hookSpecificOutput || {};
  return { decision: h.permissionDecision || "none", reason: String(h.permissionDecisionReason || ""), stderr: String(done.stderr || "") };
}

function assertNoLeak(g, label) {
  for (const s of LEAKS) assert.ok(!g.reason.includes(s), `${label}: the ask text holds ${JSON.stringify(s)}:\n${g.reason}`);
}

// baseline — without a fault the same reset is allowed, so each fault case below flips a real allow.
function baseline() {
  const g = gate(null);
  assert.strictEqual(g.decision, "allow", JSON.stringify(g));
}

function loadFailureAsks() {
  baseline();
  // reason-block failing leaves no wording module (the plain ask); ./decide loads after it (the reason block).
  const ROWS = [
    ["hooks/workflow-state/reentry/reason-block.js", /^RESET_FROM_outline: fault fixture reset\nwhy: the reentry limit could not be judged \(judge-failed\); asking\.$/],
    ["hooks/gate-reset-from-sentinel/decide.js", /^RESET_FROM_outline needs your approval: fault fixture reset\nwhy: error: judge-failed\n/],
  ];
  for (const [suffix, text] of ROWS) {
    const g = gate({ F3170_FAULT_LOAD: suffix });
    assert.strictEqual(g.decision, "ask", `${suffix}: ${JSON.stringify(g)}`);
    assert.match(g.reason, text, `${suffix}: the ask names the reset and gives the code only:\n${g.reason}`);
    assert.match(g.stderr, /fault-preload/, `${suffix}: the error itself goes to stderr`);
  }
}

function loadFailureHidesMessageAndPath() {
  for (const suffix of ["hooks/workflow-state/reentry/reason-block.js", "hooks/gate-reset-from-sentinel/decide.js"]) {
    const g = gate({ F3170_FAULT_LOAD: suffix });
    assert.strictEqual(g.decision, "ask", `${suffix}: ${JSON.stringify(g)}`);
    assertNoLeak(g, suffix);
  }
}

function decideThrowAsks() {
  baseline();
  const inner = gate({ F3170_FAULT_EXPORT: "hooks/workflow-state/reentry/index.js#limitSteps", F3170_FAULT_MESSAGE: SECRET });
  assert.strictEqual(inner.decision, "ask", JSON.stringify(inner));
  assert.match(inner.reason, /why: error: decide-failed/, `a throw inside decideReset is decide-failed:\n${inner.reason}`);
  const outer = gate({ F3170_FAULT_EXPORT: "hooks/gate-reset-from-sentinel/decide.js#decideReset", F3170_FAULT_MESSAGE: SECRET });
  assert.strictEqual(outer.decision, "ask", JSON.stringify(outer));
  assert.match(outer.reason, /why: error: judge-failed/, `decideReset itself throwing is judge-failed:\n${outer.reason}`);
}

function thrownMessageHidden() {
  for (const fault of ["hooks/workflow-state/reentry/index.js#limitSteps", "hooks/gate-reset-from-sentinel/decide.js#decideReset"]) {
    const g = gate({ F3170_FAULT_EXPORT: fault, F3170_FAULT_MESSAGE: SECRET });
    assert.strictEqual(g.decision, "ask", `${fault}: ${JSON.stringify(g)}`);
    assertNoLeak(g, fault);
  }
}

function controlCharsBlanked() {
  const reason = "\x01\x1b[31m\x07forged line";
  const ROWS = [
    ["load failure (plain ask)", { F3170_FAULT_LOAD: "hooks/workflow-state/reentry/reason-block.js" }, /^RESET_FROM_outline: {3}\[31m forged line\n/],
    ["decide throw (reason block)", { F3170_FAULT_EXPORT: "hooks/gate-reset-from-sentinel/decide.js#decideReset", F3170_FAULT_MESSAGE: SECRET },
      /^RESET_FROM_outline needs your approval: {3}\[31m forged line\n/],
  ];
  for (const [label, fault, head] of ROWS) {
    const g = gate(fault, reason);
    assert.strictEqual(g.decision, "ask", `${label}: ${JSON.stringify(g)}`);
    assert.ok(!CONTROL.test(g.reason), `${label}: no control character survives:\n${JSON.stringify(g.reason)}`);
    assert.ok(!g.reason.includes("\x1b"), `${label}: ESC blanked`);
    assert.match(g.reason, head, `${label}: the leading control characters became spaces:\n${JSON.stringify(g.reason)}`);
  }
}

module.exports = { loadFailureAsks, loadFailureHidesMessageAndPath, decideThrowAsks, thrownMessageHidden, controlCharsBlanked };

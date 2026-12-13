"use strict";
// Tests: hooks/workflow-mark.js, hooks/lib/tool-command-text.js
// Tags: TL2, sentinel, powershell, monitor, workflow-mark, posttooluse, subprocess, state-isolation, scope:issue-specific, pwsh-not-required
// #3262: a sentinel echoed through PowerShell or Monitor must never take effect. workflow-gate refuses the call
// before it runs; this file pins the second line of defence — workflow-mark (PostToolUse) leaves every state
// and plan file untouched for PowerShell / Monitor payloads. Positive control: the same payload sent as Bash
// does change state, so "unchanged" is not an artefact of a broken fixture.
// TL3 gap: the host's PostToolUse routing for PowerShell is not exercised here; the hook is spawned directly.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDE_PROJECT_DIR;
const ROOT = path.resolve(__dirname, "..", "..");
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3262mk-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
after(() => { restore(); fs.rmSync(SCRATCH, { recursive: true, force: true }); });
const STATE = process.env.WORKFLOW_STATE_DIR;
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const { VALID_STEPS } = require(path.join(ROOT, "hooks", "workflow-state.js"));
const ENV = { ...process.env, AGENTS_MAIN_ROOT: ROOT, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") };
delete ENV.CLAUDE_CODE_SESSION_ID;
delete ENV.CLAUDECODE;

function seed(sid) {
  const now = new Date().toISOString();
  const steps = Object.fromEntries(VALID_STEPS.map((s) => [s, { status: "pending", updated_at: null }]));
  steps.workflow_init = { status: "complete", updated_at: now };
  steps.clarify_intent = { status: "complete", updated_at: now };
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(path.join(STATE, `${sid}.json`), JSON.stringify({ version: 1, session_id: sid, steps }));
}
// snap() -> one string of every file under the pinned state and plans dirs.
function snap() {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[p] = fs.readFileSync(p, "utf8");
    }
  };
  walk(STATE); walk(PLANS);
  return JSON.stringify(out);
}
function mark(tool, command, sid) {
  const payload = { session_id: sid, hook_event_name: "PostToolUse", cwd: SCRATCH, tool_name: tool, tool_input: { command }, tool_response: { exit_code: 0 } };
  const r = spawnSync(process.execPath, [path.join(ROOT, "hooks", "workflow-mark.js")],
    { input: JSON.stringify(payload), env: ENV, cwd: SCRATCH, encoding: "utf8", timeout: 60000, windowsHide: true });
  assert.ok(!r.error, `workflow-mark spawned: ${r.error && r.error.message}`);
  assert.strictEqual(r.status, 0, `workflow-mark exit 0: ${String(r.stderr).slice(0, 200)}`);
  return r;
}
const SENTINELS = [
  'echo "<<WORKFLOW_NEXT_STEP_PAUSE: probe pause>>"',
  'echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: docs only change probe>>"',
  'echo "<<WORKFLOW_MARK_STEP_research_complete>>"',
  'echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF: probe emergency reason>>"',
  'echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED: the issue body is precise>>"',
];
let n = 0;

caseBegin("mark-inert-for-powershell-monitor", "hooks/workflow-mark.js");
test("workflow-mark changes no state for a sentinel echoed through PowerShell / Monitor", () => {
  const changed = [];
  for (const tool of ["PowerShell", "Monitor"]) {
    for (const cmd of SENTINELS) {
      const sid = `f3262mk-${++n}`;
      seed(sid);
      const before = snap();
      const r = mark(tool, cmd, sid);
      if (snap() !== before) changed.push(`${tool}: ${cmd}`);
      assert.doesNotMatch(String(r.stdout) + String(r.stderr), /WORKFLOW_[A-Z_]+.*(applied|recorded|marked)/i, `${tool} reports nothing applied`);
    }
  }
  assert.deepStrictEqual(changed, [], "state changed by a non-command shell tool");
});
caseEnd();

caseBegin("mark-inert-for-bash-pwsh-wrapper", "hooks/workflow-mark.js");
test("workflow-mark changes no state for a sentinel echo wrapped in `pwsh -c` / `powershell -c` from Bash", () => {
  const changed = [];
  for (const shell of ["pwsh", "powershell"]) {
    for (const cmd of SENTINELS) {
      const wrapped = `${shell} -c '${cmd}'`;
      const sid = `f3262mk-${++n}`;
      seed(sid);
      const before = snap();
      mark("Bash", wrapped, sid);
      if (snap() !== before) changed.push(wrapped);
    }
  }
  assert.deepStrictEqual(changed, [], "state changed by a sentinel that is not a standalone Bash echo");
});
caseEnd();

caseBegin("mark-bash-positive-control", "hooks/workflow-mark.js");
test("control: the same sentinels echoed through Bash do change state", () => {
  const inert = [];
  for (const cmd of SENTINELS) {
    const sid = `f3262mk-${++n}`;
    seed(sid);
    const before = snap();
    mark("Bash", cmd, sid);
    if (snap() === before) inert.push(cmd);
  }
  assert.deepStrictEqual(inert, [], "Bash sentinel left state unchanged — fixture is broken");
});
caseEnd();

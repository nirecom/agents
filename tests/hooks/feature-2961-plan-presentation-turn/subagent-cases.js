"use strict";
// #2961 subagent case: a plan written by a subagent reaches show-plan-link with the main session's
// session_id and its own agent_id. The turn marker lands under the main sid; a write before the audit
// settled gets the INTERIM duty, a write after it the duty to end the turn with the line.
// Called from ../feature-2961-plan-presentation-turn.js, which owns the case markers.
const path = require("path");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const C = require("./common");

const { R, S } = C;
const HOOK = path.join(C.ROOT, "hooks", "show-plan-link.js");

// subagentWrite(s) -> the context the real hook adds to a subagent's Write of the stage's plan.
function subagentWrite(s) {
  const input = {
    session_id: s.sid, agent_id: "a2961sub", agent_type: "outline-planner", hook_event_name: "PostToolUse",
    tool_name: "Write", tool_input: { file_path: s.plan, content: "rewritten" }, tool_response: { success: true }, cwd: R.TDIR,
  };
  const env = R.envFor({ mode: "plan-sync-off", env: { CONV_LANG: "english", PLAN_SYNC_REMOTE_URL: "" } });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env, encoding: "utf8", timeout: 60000, cwd: R.TDIR });
  assert.equal(r.status, 0, `hook exit ${r.status}: ${r.stderr}`);
  let json = {};
  try { json = JSON.parse(r.stdout || "{}"); } catch (_) { json = {}; }
  return String((json.hookSpecificOutput || {}).additionalContext || "");
}

function subagentMidTurnThenPresentation() {
  const s = C.at("outline", { audit: false });
  const before = R.turnMarkersLeft(s.sid);
  const interim = C.need("hooks/lib/plan-link.js", "INTERIM_DUTY");
  const mid = subagentWrite(s);
  assert.equal(R.turnMarkersLeft(s.sid), before + 1, "the subagent's write leaves its turn marker under the main sid");
  assert.ok(mid.includes(interim), `the mid-turn write gets INTERIM_DUTY:\n${mid}`);
  assert.ok(!mid.includes(C.ON_HEAD) && !mid.includes(C.ON_ONE_HEAD), `no link-line duty:\n${mid}`);
  S.settle(s.sid, "outline", "CONTINUE");
  const ready = subagentWrite(s);
  assert.ok(!ready.includes(interim), `settled: no INTERIM_DUTY:\n${ready}`);
  assert.ok(ready.includes(C.ON_HEAD) || ready.includes(C.ON_ONE_HEAD), `settled: the link-line duty:\n${ready}`);
}

module.exports = { subagentMidTurnThenPresentation };

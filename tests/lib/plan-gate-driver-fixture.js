"use strict";
// tests/lib/plan-gate-driver-fixture.js
// Tests: tests/lib/plan-gate-driver-fixture.js
// Tags: test-infrastructure, shared-lib, confirm-gate, confirm-checkpoint, stop-hook, fixture, scope:common
// Sessions at one plan step and the two approval hooks, run as child processes under a per-call config
// root with plan-sync off (so a plan line has no URL). For drivers whose subject is the CONFIRM_* flag;
// a full approval scene with published plans is approval-scene-fixture.js.
// Requires WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR pinned by the calling test.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const F = require("../hooks/feature-2277-plan-approval-gate/fixture");
const CE = require("./confirm-env-fixture");
const PCAS = require("./pre-confirm-audit-settle");
const SEED = require("./presentation-state-seed");

const ROOT = F.ROOT;
const TDIR = path.join(F.STATE_DIR, "pgd-transcripts");
fs.mkdirSync(TDIR, { recursive: true });
const BASE_VARS = { CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on", PLAN_LANG: "english", PLAN_SYNC_REMOTE_URL: "" };
const cfg = (over) => CE.confirmEnvRoot(path.join(F.STATE_DIR, "pgd-cfg"), Object.assign({}, BASE_VARS, over || {}));

// envFor(cfgDir) -> the child env of that config root, without a session id.
function envFor(cfgDir) {
  const env = CE.childEnvWith(cfgDir);
  delete env.CLAUDE_CODE_SESSION_ID;
  return env;
}
// linesFor(sid, stage) -> {plan, line}: the plan path and the plan line of a plan without a URL.
function linesFor(sid, stage) {
  const plan = path.resolve(F.planPath(sid, stage));
  return { plan, line: `${stage}: \`${plan.replace(/\\/g, "/")}\` (no URL: plan-sync-off)` };
}

function runHook(rel, input, cfgDir) {
  const r = spawnSync(process.execPath, [path.join(ROOT, rel)], {
    input: JSON.stringify(input), env: envFor(cfgDir), encoding: "utf8", timeout: 60000, cwd: TDIR,
  });
  let json = {};
  try { json = r.stdout ? JSON.parse(r.stdout) : {}; } catch (_) { json = { unparsed: r.stdout }; }
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "", json };
}

// echo(sid, stage, cfgDir) -> {rc, json, denied, skipped, dialog} of the stage's CONFIRM echo, its
// pre-confirm audit settled on the plan as it is now.
function echo(sid, stage, cfgDir) {
  PCAS.trySettle(sid, stage, "CONTINUE");
  const command = `echo "<<WORKFLOW_CONFIRM_${stage.toUpperCase()}: approve the ${stage} plan>>"`;
  const r = runHook("hooks/confirm-checkpoint.js", { session_id: sid, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }, cfgDir);
  const msg = String(r.json.systemMessage || "");
  const denied = (r.json.hookSpecificOutput || {}).permissionDecision === "deny";
  const skipped = r.rc === 0 && msg.startsWith("[confirm-skipped");
  return Object.assign(r, { denied, skipped, dialog: r.rc === 0 && msg !== "" && !skipped && !denied });
}

// stop(sid, text, cfgDir) -> {rc, out, json, blocked}: a new prompt's turn that ends with `text` stops.
function stop(sid, text, cfgDir) {
  require(path.join(ROOT, "hooks/lib/prompt-turn-id")).writePromptTurn(sid, null, null);
  const tp = path.join(TDIR, `${sid}-${crypto.randomBytes(4).toString("hex")}.jsonl`);
  const entry = (type, content) => JSON.stringify({ type, uuid: crypto.randomUUID(), message: { role: type, content } });
  fs.writeFileSync(tp, `${entry("user", "write the plan")}\n${entry("assistant", [{ type: "text", text }])}\n`);
  const r = runHook("hooks/stop-confirm-plan-guard.js", {
    session_id: sid, transcript_path: tp, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: text,
  }, cfgDir);
  return Object.assign(r, { blocked: r.rc === 2 || r.json.decision === "block" });
}

const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };

module.exports = {
  ROOT, F, CE, TDIR, cfg, envFor, linesFor, runHook, echo, stop, show, check: F.check, uuidSid: () => crypto.randomUUID(),
  seedAsked: SEED.seedAsked, stageOf: SEED.stageOf,
};

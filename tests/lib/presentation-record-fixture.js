"use strict";
// tests/lib/presentation-record-fixture.js
// Tests: tests/lib/presentation-record-fixture.js
// Tags: test-infrastructure, shared-lib, presentation-record, presentation-receipt, confirm-plan, fixture, scope:common
// #2935: a presentation is recorded by its writer (bin/plan-link --step, show-plan-link after-write,
// bin/pr-link, pr-created-link) outside the Stop hook, per prompt turn. This fixture drives the real
// plan-side writer as a child process, opens a new prompt turn the way UserPromptSubmit does, and
// reads the record files back. It never writes a record itself, so a test built on it fails until
// the writers record. Requires WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR pinned by the caller first.
const assert = require("assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const R = require("../hooks/feature-2729-presentation-receipt/fixture");

const ROOT = R.ROOT;
// The plan artifact name is the member name for the three plan members (detail plan, member table).
const PLAN_MEMBERS = ["intent", "outline", "detail"];
const MEMBERS = PLAN_MEMBERS.concat(["user_verification"]);

const recordPath = (sid, member) => path.join(R.stateDirOf(sid), `${sid}.presentation-record-${member}.json`);
function readRecord(sid, member) {
  try { return JSON.parse(fs.readFileSync(recordPath(sid, member), "utf8")); } catch (_) { return null; }
}
const recordExists = (sid, member) => fs.existsSync(recordPath(sid, member));
// recordFiles(sid) -> every file name in the state dir that belongs to the session's records (tmp files included).
function recordFiles(sid) {
  try { return fs.readdirSync(R.stateDirOf(sid)).filter((n) => n.startsWith(`${sid}.presentation-record-`)); } catch (_) { return []; }
}

// newPromptTurn(sid) -> the new prompt turn id, written where UserPromptSubmit writes it.
function newPromptTurn(sid, transcriptPath) {
  return require(path.join(ROOT, "hooks/lib/prompt-turn-id")).writePromptTurn(sid, null, transcriptPath);
}
function promptTurn(sid) {
  const t = require(path.join(ROOT, "hooks/lib/prompt-turn-id")).readPromptTurn(sid);
  return t ? t.turnId : null;
}

// planLink(sid, artifact, o) -> {rc, out, err, line}: bin/plan-link --session <sid> --step <step> run
// as the model runs it, in the #2729 child env (config root, publish-mode preload). line is the
// artifact's plan-link line as printed (the line the model ends its turn with).
function planLink(sid, artifact, o) {
  const step = R.STEP[artifact];
  const r = spawnSync(process.execPath, [path.join(ROOT, "bin/plan-link"), "--session", sid, "--step", step], {
    env: R.envFor(o || {}), encoding: "utf8", timeout: 60000, cwd: R.TDIR,
  });
  const out = r.stdout || "";
  const line = out.split(/\r?\n/).find((l) => l.startsWith(`${artifact}:`)) || "";
  return { rc: r.status, out, err: r.stderr || "", line };
}

// presentVia(s, stages, o) -> {lines, close, runs}: every stage's line from bin/plan-link (the
// recording writer), joined into the closing text a presentation turn ends with. The line is the
// CLI's own output, never a fixture stand-in: a non-zero exit, or a missing or wrong URL line,
// throws here, so a plan-link that stops printing its line cannot pass as a presentation.
function presentVia(s, stages, o) {
  const runs = stages.map((st) => planLink(s.sid, st, o));
  // Compared up to the local-path suffix " (`<path>`)": its separators are the OS's (backslashes on Windows).
  const urlPart = (l) => String(l || "").split(" (`")[0];
  runs.forEach((r, i) => {
    assert.equal(r.rc, 0, `bin/plan-link --step ${R.STEP[stages[i]]} exit ${r.rc}: ${r.err}`);
    assert.equal(urlPart(r.line), urlPart(R.linesFor(s.sid, stages[i]).urlLine), `bin/plan-link printed no ${stages[i]} URL line: ${r.out}`);
  });
  const lines = runs.map((r) => r.line);
  return { runs, lines, close: "Here is the plan.\n\n" + lines.join("\n") };
}

// afterWrite(sid, artifact, o) -> {rc, ctx}: show-plan-link's after-write path (emitForArtifacts, the
// PostToolUse of a Write or Edit on the plan) run as a child with a pushed sync result, the way the
// hook runs right after the tool wrote the plan. o.cfg picks the config root.
const EMIT_DRIVER = path.join(__dirname, "..", "hooks", "feature-2961-plan-presentation-turn", "emit-driver.js");
function afterWrite(sid, artifact, o) {
  const plan = R.linesFor(sid, artifact).plan;
  const scene = { root: ROOT, sid, plans: [plan], result: { status: "pushed", url: R.BLOB + path.basename(plan) }, cwd: R.TDIR };
  const env = R.envFor({ cfg: (o || {}).cfg, env: { F2961_EMIT: JSON.stringify(scene), CONV_LANG: "english" } });
  const r = spawnSync(process.execPath, [EMIT_DRIVER], { env, encoding: "utf8", timeout: 60000, cwd: R.TDIR });
  let json = {};
  try { json = JSON.parse(r.stdout || "{}"); } catch (_) { json = {}; }
  return { rc: r.status, err: r.stderr || "", ctx: String((json.hookSpecificOutput || {}).additionalContext || "") };
}

// sleepMs(ms): a blocking pause, so record and transcript timestamps are strictly ordered.
function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
// stamped(entry, iso) -> the transcript entry with a timestamp (the Stop picks a record version by it).
const stamped = (entry, iso) => Object.assign({}, entry, { timestamp: iso || new Date().toISOString() });

// sessionAtStep(step, o) -> {sid}: a session whose every step before `step` is complete (the three
// plans written and approved) and `step` pending, e.g. push_branch (commit-push) or user_verification.
// The delivery path is recorded (o.delivery, default pull_request): the release steps and the
// USER_VERIFIED PR check follow it. The v4->v5 migration derives the path of a pre-v5 stream from its
// worktree evidence, so session_worktree is recorded with it for the pull_request path.
const PLAN_APPROVALS = [{ step: "clarify_intent" }, { step: "outline" }, { step: "detail" }];
function deliveryTop(delivery) {
  const top = { delivery_path: delivery };
  if (delivery === "pull_request") top.session_worktree = R.TDIR;
  return top;
}
function stepsUpTo(step) {
  const steps = {};
  for (const n of require(path.join(ROOT, "hooks/workflow-state/step-table")).stepNames()) {
    if (n === step) { steps[n] = "pending"; break; }
    steps[n] = "complete";
  }
  return steps;
}
function sessionAtStep(step, o) {
  const sid = R.uuidSid((o || {}).tag);
  const delivery = (o || {}).delivery || "pull_request";
  for (const a of PLAN_MEMBERS) R.F.writePlan(sid, a);
  R.F.writeState(sid, stepsUpTo(step), PLAN_APPROVALS, deliveryTop(delivery));
  return { sid, step, delivery };
}
// advanceTo(s, step): rewrites the session's state so `step` is the current step (plans stay approved).
function advanceTo(s, step) {
  R.F.writeState(s.sid, stepsUpTo(step), PLAN_APPROVALS, deliveryTop(s.delivery || "pull_request"));
  s.step = step;
  return s;
}

module.exports = {
  R, ROOT, PLAN_MEMBERS, MEMBERS, recordPath, readRecord, recordExists, recordFiles,
  newPromptTurn, promptTurn, planLink, presentVia, afterWrite, sleepMs, stamped, sessionAtStep, advanceTo,
};

"use strict";
// Case bodies of the #3280 caller checks: each hook that writes a PostToolUse additionalContext adds no
// directive to a main-session PostToolUse call, due or not (the periodic reinject carries it), and keeps
// the prefix on Stop, UserPromptSubmit, no tool_use_id and no input.
// ctx = {F, TMP, TX, TEXT, prefixed, directive} from tests/hooks/feature-3280-conv-lang-tool-call.js.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const C = require("../../lib/system-message-contract");

const DUE = () => ({ count: 9, epoch: 0, calls: [] });
const show = (v) => JSON.stringify(v);

function spawnHook(F, rel, input, cwd, extraEnv = {}) {
  const env = Object.assign({}, process.env, { CONV_LANG: "japanese" }, extraEnv);
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [path.join(F.ROOT, rel)],
    { input: JSON.stringify(input), env, cwd, encoding: "utf8", timeout: 60000 });
  if (r.error) throw r.error;
  const line = String(r.stdout).trim().split("\n").filter(Boolean).pop() || "{}";
  let json = {};
  try { json = JSON.parse(line); } catch (_e) { /* not JSON */ }
  const h = json.hookSpecificOutput || {};
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json, ctx: typeof h.additionalContext === "string" ? h.additionalContext : "" };
}

// No directive on a main-session PostToolUse call, one leading directive elsewhere: the shared verdicts.
function assertNoDirective(got, marker, label) {
  assert.ok(got.includes(marker), `${label}: fixture — the hook's own text arrives: ${show(got)}`);
  assert.strictEqual(C.countDirective(got), 0, `${label}: a main PostToolUse call carries no directive of its own: ${show(got)}`);
}
function assertPrefixed(got, marker, label) {
  assert.ok(got.includes(marker), `${label}: fixture — the hook's own text arrives: ${show(got)}`);
  assert.ok(C.prefixedOnce(got, "japanese"), `${label}: the directive leads exactly once: ${show(got)}`);
}

function progressNudge({ F, TMP }) {
  const S = require(path.join(F.ROOT, "hooks", "workflow-state", "state-io"));
  const cfg = path.join(TMP, "pn-cfg");
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, ".env"), "CONFIRM_OUTLINE=off\nCONFIRM_DETAIL=off\n");
  const preload = path.join(TMP, "pn-fixed-evaluate.js");
  fs.writeFileSync(preload, "require(process.env.F3280_EVALUATE).evaluate = () => process.env.F3280_CTX;\n");
  const env = { AGENTS_MAIN_ROOT: cfg, NODE_OPTIONS: `--require "${preload.replace(/\\/g, "/")}"`,
    F3280_EVALUATE: path.join(F.ROOT, "hooks", "progress-nudge", "evaluate.js"), F3280_CTX: "[progress check] PN-TEXT" };
  const run = (sid, extra) => {
    S.writeState(sid, S.createInitialState(sid, { cwd: "/x", git_branch: "feature/x" }));
    S.markStep(sid, "workflow_init", "complete");
    const tx = path.join(TMP, `${sid}.jsonl`);
    if (!fs.existsSync(tx)) fs.writeFileSync(tx, "");
    const input = Object.assign({ session_id: sid, transcript_path: tx, cwd: TMP, hook_event_name: "PostToolUse",
      tool_name: "Bash", tool_input: { command: "true" }, tool_response: {} }, extra);
    const r = spawnHook(F, "hooks/progress-nudge.js", input, TMP, env);
    assert.strictEqual(r.status, 0, `progress-nudge exit ${r.status}: ${r.stderr}`);
    return r.ctx;
  };
  // The unchanged-behaviour check runs first, so it reports even while the PostToolUse checks are red.
  const stop = F.newSid("pn-stop");
  F.seedCar(stop, DUE());
  const s = run(stop, { hook_event_name: "Stop", tool_name: undefined, tool_input: undefined, tool_response: undefined });
  assertPrefixed(s, "PN-TEXT", "progress-nudge Stop on a due count");
  const fresh = F.newSid("pn-fresh");
  assertNoDirective(run(fresh, { tool_use_id: "n1" }), "PN-TEXT", "progress-nudge PostToolUse not due");
  const due = F.newSid("pn-due");
  F.seedCar(due, DUE());
  assertNoDirective(run(due, { tool_use_id: "n1" }), "PN-TEXT", "progress-nudge PostToolUse due");
}

function workflowMarkEmit({ F, TX }) {
  const { renderOutput } = require(path.join(F.ROOT, "hooks", "workflow-mark", "emit.js"));
  const input = (sid, id, extra) => F.input(sid, id, TX, extra);
  const info = [{ severity: "info", text: "MARK-INFO" }];
  const unapplied = [{ severity: "unapplied", text: "MARK-REFUSED" }];
  const ctxOf = (r) => ((JSON.parse(r.stdout || "{}").hookSpecificOutput || {}).additionalContext) || "";
  assertPrefixed(ctxOf(renderOutput(info, "exit2")), "MARK-INFO", "emit INFO without input");
  assertPrefixed(ctxOf(renderOutput(unapplied, "block-decision")), "MARK-REFUSED", "emit block-decision without input");
  const ups = F.newSid("wm-ups");
  F.seedCar(ups, DUE());
  assertPrefixed(ctxOf(renderOutput(info, "exit2", input(ups, "w3", { hook_event_name: "UserPromptSubmit" }))),
    "MARK-INFO", "emit INFO on a non-PostToolUse input");
  const due = F.newSid("wm-due");
  F.seedCar(due, DUE());
  const strong = renderOutput(unapplied, "exit2", input(due, "w4"));
  assert.strictEqual(strong.exitCode, 2, "control: the exit-2 channel is unchanged");
  assertNoDirective(ctxOf(renderOutput(info, "exit2", input(due, "w1"))), "MARK-INFO", "emit INFO due");
  const dueB = F.newSid("wm-due-b");
  F.seedCar(dueB, DUE());
  assertNoDirective(ctxOf(renderOutput(unapplied, "block-decision", input(dueB, "w2"))), "MARK-REFUSED", "emit block-decision due");
}

function workflowRunTests({ F, TMP }) {
  const run = (sid, id) => {
    const input = { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", cwd: TMP,
      tool_input: { command: "bash tests/run-all.sh" }, tool_response: { stdout: "", stderr: "", exit_code: 0 } };
    if (id) input.tool_use_id = id;
    const r = spawnHook(F, "hooks/workflow-run-tests.js", input, TMP);
    assert.strictEqual(r.status, 0, `workflow-run-tests exit ${r.status}: ${r.stderr}`);
    return r.ctx;
  };
  const noId = F.newSid("rt-noid");
  F.seedCar(noId, DUE());
  assertPrefixed(run(noId, null), "run_tests", "workflow-run-tests without tool_use_id");
  const due = F.newSid("rt-due");
  F.seedCar(due, DUE());
  assertNoDirective(run(due, "r1"), "run_tests", "workflow-run-tests due");
}

let splSeq = 0;
function showPlanLink({ F, TMP }) {
  const cfg = path.join(TMP, "spl-cfg");
  fs.mkdirSync(cfg, { recursive: true });
  const driver = path.join(TMP, "spl-driver.js");
  fs.writeFileSync(driver, [
    "const s = JSON.parse(process.env.F3280_SCENE);",
    "const input = Object.assign({ session_id: s.sid, cwd: s.cwd, tool_name: 'Write' }, s.extra);",
    "require(s.hook).emitForArtifacts([s.plan], input, { sync: () => ({ status: 'off' }) });",
  ].join("\n"));
  const emit = (extra, seed) => {
    const sid = `3280cccc-${String(++splSeq).padStart(4, "0")}-4aaa-8bbb-000000000001`;
    if (seed) F.seedCar(sid, seed);
    const plan = path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`);
    const scene = { sid, plan, cwd: TMP, extra, hook: path.join(F.ROOT, "hooks", "show-plan-link.js") };
    const env = Object.assign({}, process.env, { F3280_SCENE: JSON.stringify(scene), CONV_LANG: "japanese",
      AGENTS_MAIN_ROOT: cfg, PLAN_SYNC_REMOTE_URL: "" });
    delete env.CLAUDE_CODE_SESSION_ID;
    const r = spawnSync(process.execPath, [driver], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
    assert.strictEqual(r.status, 0, `show-plan-link driver exit ${r.status}: ${r.stderr}`);
    const json = JSON.parse(r.stdout || "{}");
    return ((json.hookSpecificOutput || {}).additionalContext) || "";
  };
  const post = (id) => ({ hook_event_name: "PostToolUse", tool_use_id: id });
  assertPrefixed(emit({}, DUE()), "PLAN_SYNC_REMOTE_URL", "show-plan-link without event or tool_use_id");
  assertNoDirective(emit(post("s2"), null), "PLAN_SYNC_REMOTE_URL", "show-plan-link not due");
  assertNoDirective(emit(post("s1"), DUE()), "PLAN_SYNC_REMOTE_URL", "show-plan-link due");
}

function verbatimDisplayGuard({ F, TMP }) {
  const V = require("../../lib/verbatim-display-fixture");
  assert.ok(fs.existsSync(path.join(F.ROOT, V.DISPLAY)), `NOT YET IMPLEMENTED: ${V.DISPLAY}`);
  const sid = F.newSid("vdg");
  V.placeNote(sid, "VERBATIM-BODY");
  const tx = V.writeTranscript(path.join(TMP, "vdg-transcripts"), sid, "All done here.");
  const r = spawnHook(F, V.DISPLAY, { session_id: sid, transcript_path: tx, hook_event_name: "Stop" }, TMP,
    { CLAUDE_PROJECT_DIR: process.env.WORKFLOW_STATE_DIR });
  assert.strictEqual(r.json.decision, "block", `fixture: a body not shown blocks: ${r.stdout} ${r.stderr}`);
  const reason = String(r.json.reason || "");
  assert.ok(reason.includes("VERBATIM-BODY"), `fixture: the block reason arrives: ${show(reason.slice(0, 200))}`);
  assert.ok(reason.startsWith(C.directiveSentence("japanese")), `the directive now leads the reason: ${show(reason.slice(0, 200))}`);
  assert.strictEqual(C.countDirective(reason), 1, "exactly one directive in the reason");
}

module.exports = { progressNudge, workflowMarkEmit, workflowRunTests, showPlanLink, verbatimDisplayGuard };

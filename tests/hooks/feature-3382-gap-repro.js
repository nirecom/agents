#!/usr/bin/env node
"use strict";
// Tests: settings.json, hooks/workflow-mark.js, bin/render-final-report.js, hooks/stop-premature-stop-guard.js
// Tags: TL2, hooks, stop-hook, final-report, session-close, reproduction, scope:issue-specific, pwsh-not-required
// #3382: the four ways a session ended with the Final Report missing or unshown. Each route first runs a control
// (`setup:` when it fails) and then the reproduction (`gap:` when the hole is open). Only entrypoints that exist
// before the fix are named here; the Stop hooks are read from settings.json.
// TL3 gap (what this test does NOT catch):
// - whether a live Claude Code session prints the body after the block, and the real transcript it writes
// Closest-to-action mitigation: every registered Stop hook runs as a real child process on a Stop stdin payload.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const F = require("./feature-2852-reset-allowance/fixture");
const V = require("../lib/verbatim-display-fixture");

const BASE = path.join(path.dirname(process.env.WORKFLOW_STATE_DIR), "gap-repro");
const CWD = path.join(BASE, "project");
const TRANSCRIPTS = path.join(BASE, "transcripts", "p");
const HOME = path.join(BASE, "home");
for (const d of [process.env.WORKFLOW_STATE_DIR, process.env.WORKFLOW_PLANS_DIR, CWD, TRANSCRIPTS, HOME]) fs.mkdirSync(d, { recursive: true });

function childEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE$|CLAUDE_CODE_SESSION_ID$|CONFIRM_|ENFORCE_|AUTO_MERGE_)/.test(k)) delete env[k];
  return Object.assign(env, {
    CONV_LANG: "english", ENFORCE_WORKFLOW: "on", ENFORCE_WORKTREE: "on", HOME, USERPROFILE: HOME,
    CLAUDE_PROJECT_DIR: CWD, CLAUDE_TRANSCRIPT_BASE_DIR: path.dirname(TRANSCRIPTS),
  });
}

function run(rel, args, input) {
  const file = path.join(F.ROOT, rel);
  if (!fs.existsSync(file)) throw new Error(`${rel} does not exist`);
  const r = spawnSync(process.execPath, [file, ...args], { cwd: CWD, env: childEnv(), encoding: "utf8", timeout: 60000, input: input === undefined ? "" : input });
  if (r.error || r.status === null) throw new Error(`${rel} did not run: ${r.error || r.signal}`);
  if (/Cannot find module|SyntaxError/.test(r.stderr)) throw new Error(`${rel} did not start: ${r.stderr}`);
  return r;
}

function setup(label, fn) {
  try { return fn(); } catch (e) { throw new Error(`setup: ${label}: ${e.message}`, { cause: e }); }
}

function stopHooks() {
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  const names = settings.hooks.Stop.flatMap((m) => m.hooks).map((h) => /hooks\/([\w-]+\.js)/.exec(h.command)).filter(Boolean).map((m) => m[1]);
  assert.ok(names.length > 0, "settings.json registers Stop hooks");
  return names;
}

// stopBlocks(sid, active) -> [{hook, reason}] over the registered Stop hooks, in their order.
function stopBlocks(sid, active) {
  const input = JSON.stringify({
    session_id: sid, hook_event_name: "Stop", stop_hook_active: active, cwd: CWD,
    transcript_path: path.join(TRANSCRIPTS, `${sid}.jsonl`), last_assistant_message: "The close is done.",
  });
  const out = [];
  for (const name of stopHooks()) {
    const r = run(`hooks/${name}`, [], input);
    let json = null;
    try { json = JSON.parse(r.stdout.trim().split("\n").pop()); } catch (_) { /* no decision */ }
    if (json && json.decision === "block") out.push({ hook: name, reason: String(json.reason) });
  }
  return out;
}

function writeTurn(sid) {
  const at = (ms) => new Date(Date.now() + ms).toISOString();
  fs.writeFileSync(path.join(TRANSCRIPTS, `${sid}.jsonl`), [
    { type: "user", uuid: "u1", timestamp: at(-60000), message: { role: "user", content: "Close the session." } },
    { type: "assistant", uuid: "a1", timestamp: at(-50000), message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } },
    { type: "user", uuid: "u2", timestamp: at(-40000), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
    { type: "assistant", uuid: "a2", timestamp: at(100), message: { id: "m2", role: "assistant", content: [{ type: "text", text: "The close is done." }] } },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n");
}

let n = 0;
// scene(tag, pendingFrom, except) — a pull_request session that itself completed every step before pendingFrom
// and whose supervisor reviews for those steps are over.
function scene(tag, pendingFrom, except) {
  const sid = `f3382-gap-${tag}-${++n}`;
  const events = F.completeRange("workflow_init", pendingFrom).filter((e) => e.step !== except)
    .map((e) => (e.kind === "step_status" ? { ...e, origin: "mark-step" } : e));
  const state = F.seed(sid, events, { cwd: CWD });
  F.writeIntent(sid);
  const settled = state.events.filter((e) => e.kind === "step_status").map((e) => `${e.step}#${e.seq}`);
  assert.ok(F.mod("hooks/lib/supervisor-state-writer/audit-run.js").consumeTransitions(sid, settled), "reviews settled");
  return sid;
}

// body(sid) — the Final Report as the renderer prints it, with or without a result header.
function body(sid) {
  V.writeEnvFile(sid);
  const r = run("bin/render-final-report.js", ["--session", sid]);
  assert.strictEqual(r.status, 0, `renderer rc 0: ${r.stderr}`);
  const text = r.stdout.startsWith("RESULT=") ? r.stdout.slice(r.stdout.indexOf("\n---\n") + 5) : r.stdout;
  assert.match(text, /Final Report/, "renderer printed a report");
  return text.trim();
}

const statusOf = (sid, step) => (F.read(sid).steps[step] || {}).status;

function mark(sid, step) {
  return run("hooks/workflow-mark.js", [], JSON.stringify({
    session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", cwd: CWD, transcript_path: path.join(TRANSCRIPTS, `${sid}.jsonl`),
    tool_input: { command: `echo "<<WORKFLOW_MARK_STEP_${step}_complete>>"` },
    tool_response: { stdout: `<<WORKFLOW_MARK_STEP_${step}_complete>>`, stderr: "", interrupted: false },
  }));
}

caseBegin("gap-second-stop-with-unshown-report", "settings.json");
test("route 1: a Stop after an earlier block still asks for the unshown Final Report", () => {
  const { sid, text } = setup("control: first Stop", () => {
    const s = scene("active", "pre_final_report_gate");
    const t = body(s);
    writeTurn(s);
    const blocks = stopBlocks(s, false);
    assert.ok(blocks.some((b) => b.reason.includes(t)), `the first Stop blocks with the body: ${JSON.stringify(blocks)}`);
    return { sid: s, text: t };
  });
  const blocks = setup("second Stop", () => stopBlocks(sid, true));
  assert.ok(blocks.some((b) => b.reason.includes(text)),
    `gap: with stop_hook_active the unshown Final Report is not asked for: ${JSON.stringify(blocks)}`);
});
caseEnd();

caseBegin("gap-stale-yield-after-review", "settings.json");
test("route 2: a saved yield whose review is over does not end the close", () => {
  setup("control: no yield", () => {
    const s = scene("noyield", "pre_final_report_gate");
    body(s);
    writeTurn(s);
    assert.ok(stopBlocks(s, false).length > 0, "without a saved yield the Stop blocks");
  });
  const { text, blocks } = setup("saved yield", () => {
    const s = scene("yield", "pre_final_report_gate");
    const t = body(s);
    V.writeControl(s, "session-close-gate.json", { gate_action: "yield" });
    writeTurn(s);
    return { text: t, blocks: stopBlocks(s, false) };
  });
  assert.ok(blocks.some((b) => b.reason.includes(text)),
    `gap: a stale yield with no review running hides the unshown Final Report: ${JSON.stringify(blocks)}`);
  const unrendered = setup("saved yield before the report", () => {
    const s = scene("yield-early", "pre_final_report_gate");
    V.writeControl(s, "session-close-gate.json", { gate_action: "yield" });
    writeTurn(s);
    return stopBlocks(s, false);
  });
  assert.ok(unrendered.some((b) => b.reason.includes("/session-close")),
    `gap: a stale yield with no review running lets the session stop without /session-close: ${JSON.stringify(unrendered)}`);
});
caseEnd();

caseBegin("gap-closing-marks-without-display", "hooks/workflow-mark.js");
test("route 3: the closing marks are refused while the Final Report is unregistered or unshown", () => {
  setup("control: merge_to_main pending", () => {
    const s = scene("nomerge", "final_report", "merge_to_main");
    const r = mark(s, "final_report");
    assert.notStrictEqual(statusOf(s, "final_report"), "complete", "final_report is not recorded");
    assert.match(r.stdout + r.stderr, /final_report/, "the hook answered about final_report");
  });
  const accepted = [];
  for (const shown of ["unregistered", "unshown"]) {
    for (const step of ["pre_final_report_gate", "final_report"]) {
      setup(`${shown} ${step}`, () => {
        const s = scene(shown, step);
        if (shown === "unshown") body(s);
        writeTurn(s);
        mark(s, step);
        if (statusOf(s, step) === "complete") accepted.push(`${step} (${shown})`);
      });
    }
  }
  assert.deepStrictEqual(accepted, [], `gap: closing marks accepted without a shown Final Report: ${accepted.join(", ")}`);
});
caseEnd();

caseBegin("gap-second-stop-with-unfinished-step", "hooks/stop-premature-stop-guard.js");
test("route 4: a Stop after an earlier block still asks for the unfinished step", () => {
  const sid = setup("control: first Stop", () => {
    const s = scene("cleanup", "cleanup");
    writeTurn(s);
    const blocks = stopBlocks(s, false);
    assert.ok(blocks.some((b) => /C4/.test(b.reason)), `the first Stop blocks on cleanup: ${JSON.stringify(blocks)}`);
    return s;
  });
  const blocks = setup("second Stop", () => stopBlocks(sid, true));
  assert.ok(blocks.length > 0, "gap: with stop_hook_active a session whose cleanup is pending may stop");
});
caseEnd();

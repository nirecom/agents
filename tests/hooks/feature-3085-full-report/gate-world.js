"use strict";
// Drives the boundary hook of a world checkout (see world.js) as Claude Code would: JSON on stdin.
// Holds no case markers. The caller calls harness isolate() first; states live in its temp dir.
// A step is completed by an event written to the state file, so no case depends on the real writers.
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../feature-2852-reset-allowance/fixture");

const HOOK = "early-precommit-gate.js";
const CONTROL = "early-precommit.json";
const REPORT = "early-precommit-report.txt";
const NEXT_STEP = (args) => `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" ${args}`;
const NEXT = (step, rest = "--complete --next") => NEXT_STEP(`--advance --step ${step} ${rest}`);
const MARK = (step, status = "complete") => `echo "<<WORKFLOW_MARK_STEP_${step}_${status}>>"`;
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const skill = (name) => ({ tool_name: "Skill", tool_input: { skill: name } });
// The triggers of each boundary, and the step a session stands at when it fires.
const TRIGGER = {
  write_tests: bash(NEXT("write_tests")), write_tests_mark: bash(MARK("write_tests")), review_tests: skill("review-tests"),
  write_code: bash(MARK("write_code")), write_code_next: bash(NEXT("write_code")), docs: skill("review-docs"),
};
const AT = { write_tests: "write_tests", write_tests_mark: "write_tests", review_tests: "review_tests", write_code: "write_code", write_code_next: "write_code", docs: "review_docs" };
const ROOT_NAMES = (...lines) => ({ "check-root-names": { rc: 1, lines } });
const MD = (...lines) => ({ "check-md-contracts": { rc: 1, lines } });

function makeGateWorld(W) {
  let seq = 0;
  // The real limit is 105 s from process start; the preload ages the hook process by 98 s.
  const aged = W.write(W.tmp("preload"), "aged.js", `"use strict";
if (/early-precommit-gate\\.js$/.test(String(process.argv[1]))) { const real = process.uptime; process.uptime = () => real.call(process) + 98; }
`);
  const AGED = { NODE_OPTIONS: `--require ${aged.replace(/\\/g, "/")}` };

  // session(trigger, { files }) -> { sid, dir }: a linked worktree with one change, standing where the trigger fires.
  const session = (trigger = "write_tests", { files = {} } = {}) => {
    seq += 1;
    const dir = W.tree("s");
    for (const [rel, body] of Object.entries({ "note.txt": "n\n", ...files })) W.write(dir, rel, body);
    const sid = `s-3085-${process.pid}-${seq}`;
    F.seed(sid, F.completeRange("workflow_init", AT[trigger]), { cwd: dir });
    return { sid, dir };
  };
  const control = (sid, name = CONTROL) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`, name);
  const record = (sid) => (fs.existsSync(control(sid)) ? JSON.parse(fs.readFileSync(control(sid), "utf8")) : null);

  const launch = (rel, input, { cwd, gates, env }) => new Promise((resolve, reject) => {
    const file = path.join(W.H, "hooks", rel);
    if (!fs.existsSync(file)) { reject(new assert.AssertionError({ message: `hooks/${rel} does not exist` })); return; }
    const childEnv = W.envFor({ gates, env });
    const child = spawn(process.execPath, [file], { cwd, env: childEnv, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr, env: childEnv, calls: W.callsOf(childEnv) });
    });
    child.stdin.end(JSON.stringify(input));
  });

  // pre(s, trigger, opts) -> { kind: deny | notify | silent, text, ran, ... } of the PreToolUse call.
  const pre = async (s, trigger, opts = {}) => {
    const call = typeof trigger === "string" ? TRIGGER[trigger] : trigger;
    const cwd = opts.cwd || s.dir;
    const input = { hook_event_name: "PreToolUse", session_id: s.sid, cwd, ...call, ...(opts.agentId ? { agent_id: opts.agentId } : {}) };
    const r = await launch(HOOK, input, { ...opts, cwd });
    assert.strictEqual(r.status, 0, `hook rc=${r.status}: ${r.stderr.slice(-400)}`);
    const out = r.stdout.trim() ? JSON.parse(r.stdout) : {};
    const own = out.hookSpecificOutput || {};
    assert.ok(!["approve", "allow"].includes(out.decision) && !["allow", "ask"].includes(own.permissionDecision), "the hook must not answer for the others");
    const denied = own.permissionDecision === "deny";
    const text = denied ? own.permissionDecisionReason : [out.systemMessage, own.additionalContext].filter(Boolean).join("\n");
    return { ...r, text, kind: denied ? "deny" : text ? "notify" : "silent", ran: r.calls.length > 0 };
  };
  // post(s, name) — the PostToolUse call of a Skill that has started.
  const post = async (s, name) => {
    const r = await launch(HOOK, { hook_event_name: "PostToolUse", session_id: s.sid, cwd: s.dir, ...skill(name), tool_response: { success: true } }, { cwd: s.dir });
    assert.strictEqual(r.status, 0, `hook rc=${r.status}: ${r.stderr.slice(-400)}`);
    assert.deepStrictEqual(r.calls, [], "PostToolUse must not run the checks");
  };
  const sentinel = (step, key, reason = "the user accepted these findings") =>
    `echo "<<WORKFLOW_EARLY_CHECK_ACCEPTED: step=${step} key=${key}${reason ? ` ${reason}` : ""}>>"`;
  // accept(s, step, over) — the accepted sentinel as it reaches workflow-mark.js after the dialog.
  const accept = async (s, step, { key, reason } = {}) => {
    const shown = (record(s.sid) || {}).displayed || {};
    const command = sentinel(step, key || shown.key || "0".repeat(8), reason);
    const text = command.slice(6, -1);
    return launch("workflow-mark.js", {
      hook_event_name: "PostToolUse", session_id: s.sid, cwd: s.dir, ...bash(command),
      tool_response: { stdout: `${text}\n`, stderr: "", interrupted: false, exit_code: 0 },
    }, { cwd: s.dir });
  };
  const complete = (s, step) => F.append(s.sid, [F.st(step, "complete")]);
  const reopen = (s, step) => F.append(s.sid, [F.st(step, "in_progress")]);

  // stopAndAccept(s, trigger, step, gates) — the boundary stops, and the user accepts what it showed.
  const stopAndAccept = async (s, trigger, step, gates) => {
    const r = await pre(s, trigger, { gates });
    assert.strictEqual(r.kind, "deny", `${trigger}: ${r.kind} ${r.text.slice(0, 300)}`);
    await accept(s, step);
    return r;
  };
  return { session, control, record, pre, post, accept, sentinel, complete, reopen, stopAndAccept, AGED, F };
}

module.exports = { makeGateWorld, TRIGGER, AT, NEXT_STEP, NEXT, MARK, bash, skill, ROOT_NAMES, MD, HOOK, CONTROL, REPORT };

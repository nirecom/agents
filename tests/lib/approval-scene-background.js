"use strict";
// tests/lib/approval-scene-background.js
// Tests: tests/lib/approval-scene-background.js
// Tags: test-infrastructure, shared-lib, confirm-gate, stop-hook, background-wait, pr-link, fixture, scope:common
// #2935: what a scene of approval-scene-fixture.js gets from outside the turn: background work, its notices,
// the answer to an approval echo, a PM review, and the real bin/pr-link. The entries copy the shape of real
// Claude Code transcripts; every id, path and text is invented. Requires the caller's isolate() first.
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const X = require("./approval-scene-fixture");
const J = require("./approval-scene-judge");
const P = require("../hooks/feature-3144-pm-review-writer/fixture");

// --- transcript entries ---
const short = (p) => p + crypto.randomBytes(4).toString("hex");
function append(s, entry) {
  const e = Object.assign({ uuid: crypto.randomUUID(), sessionId: s.sid, timestamp: new Date().toISOString() }, entry);
  fs.appendFileSync(s.transcript, JSON.stringify(e) + "\n");
}
const call = (s, id, name, input) => append(s, { type: "assistant",
  message: { role: "assistant", id: short("msg_"), model: "fixture", content: [{ type: "tool_use", id, name, input }] } });
const answer = (s, items, extra) => append(s, Object.assign({ type: "user", message: { role: "user", content: items } }, extra));
const item = (id, content, isError) => Object.assign({ type: "tool_result", tool_use_id: id, content }, isError === undefined ? {} : { is_error: isError });

// launch(s, kind) -> task {id, taskId}: "agent" is a subagent (an audit, a reviewer), "bash" a background command (a timer, a CI monitor).
function launch(s, kind) {
  const task = { id: short("toolu_"), taskId: short("b") };
  if (kind === "agent") {
    call(s, task.id, "Agent", { description: "fixture audit", prompt: "fixture", run_in_background: true });
    answer(s, [item(task.id, [{ type: "text", text: "Async agent launched successfully." }])],
      { toolUseResult: { isAsync: true, status: "async_launched", agentId: task.taskId, description: "fixture audit", resolvedModel: "fixture", prompt: "fixture" } });
  } else {
    call(s, task.id, "Bash", { command: "sleep 600", run_in_background: true });
    answer(s, [item(task.id, `Command running in background with ID: ${task.taskId}.`, false)],
      { toolUseResult: { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: task.taskId } });
  }
  return task;
}
const noteText = (task, by) => ["<task-notification>", `<task-id>${task.taskId}</task-id>`].concat(by === "task-id" ? [] : [`<tool-use-id>${task.id}</tool-use-id>`],
  ["<status>completed</status>", "<summary>fixture work finished</summary>", "</task-notification>"]).join("\n");
// notify(s, task, by): the completion notice arrives and opens a new turn; by "task-id" it carries no tool-use-id.
function notify(s, task, by) {
  const text = noteText(task, by);
  append(s, { type: "queue-operation", operation: "enqueue", content: text });
  s.turn = X.PS.startTurn(s.sid).turn;
  s.active = false;
  append(s, { type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: text } });
}
// stopTask(s, task, {fails}): the turn stops the work with TaskStop.
function stopTask(s, task, o) {
  const id = short("toolu_");
  call(s, id, "TaskStop", { task_id: task.taskId });
  if (o && o.fails) {
    const why = `Task ${task.taskId} is not running (status: unknown)`;
    answer(s, [item(id, `<tool_use_error>${why}</tool_use_error>`, true)], { toolUseResult: `Error: ${why}` });
    return;
  }
  const r = { message: `Successfully stopped task: ${task.taskId} (sleep 600)`, task_id: task.taskId, task_type: "local_bash", command: "sleep 600" };
  answer(s, [item(id, JSON.stringify(r))], { toolUseResult: r });
}

// --- the answer to the last approval echo (s.toolUse) ---
const REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
const COMMENTED = `${REJECTED} To tell you how to proceed, the user said:\nWhy is the second section needed?`;
const result = (s, text, isError, extra) => answer(s, [item(s.toolUse, text, isError)], extra);
// reject(s): the user refused the dialog with a comment, and the model answered it in the same turn.
function reject(s) {
  result(s, COMMENTED, true, { toolUseResult: `Error: ${COMMENTED}`, toolDenialKind: "user-rejected" });
  X.say(s, "The second section covers the failure cases.");
}
// echoAgain(s): another approval echo of the same turn, written to the transcript only (no hook is run).
function echoAgain(s) {
  s.toolUse = short("toolu_");
  call(s, s.toolUse, "Bash", { command: X.command(s), description: "approval" });
}

// --- a PR whose issue belongs to a PM: its review comes before the TR5 audit ---
let PM = null;
const owners = {};
// pmScene(o) -> a PR scene (options of X.prScene) with s.ask(round) and s.ok(round) that record the request and its OK.
function pmScene(o) {
  PM = PM || P.make(X.PS.TMP);
  const pm = PM.pm("pm-a");
  const issue = 4100 + Object.keys(owners).length;
  owners[issue] = pm;
  PM.setOwners(owners);
  const s = X.prScene(Object.assign({ issues: `- example-owner/example-repo#${issue} fixture`, preloads: [P.PRELOAD],
    env: { PM3144_PR_STUB: JSON.stringify({ state: "OPEN", number: String(X.F.PR_NUMBER) }) } }, o));
  s.ask = (n) => PM.addRows(s.sid, [PM.reqRow(n || 1, pm.session_id, X.F.PR_NUMBER, X.headOf(s))]);
  s.ok = (n) => PM.addRows(s.sid, [PM.pmRow(n || 1, "OK", pm.session_id, X.F.PR_NUMBER, X.headOf(s))]);
  return s;
}

// suspend(s): the workflow of the scene's session is switched off.
const suspend = (s) => fs.writeFileSync(path.join(X.wf().getSessionStateDir(s.sid), `${s.sid}.workflow-off`), "");
// auditOf(s) -> {id, runs}: the run in the audit slot and every run id the supervisor state knows.
function auditOf(s) {
  const st = X.inScene(s, () => X.hook("lib/supervisor-state-writer").readState(s.sid));
  const a = (st && st.audit) || {};
  const id = a.audit_run_id || null;
  return { id, runs: [...new Set((a.ledger || []).map((r) => r.id).concat(id || []))].sort() };
}
// prLink(s, ...args) -> {rc, out, err}: the real bin/pr-link, run as the turn runs it.
function prLink(s, ...args) {
  const r = spawnSync(process.execPath, [path.join(X.ROOT, "bin/pr-link"), "--session", s.sid].concat(args),
    { env: X.envOf(s), cwd: s.cwd, encoding: "utf8", timeout: 60000, windowsHide: true });
  return { rc: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}

// --- judges ---
const URL_RE = /https?:\/\/\S*\/pull\/\d+/;
const noUrl = (text, what) => assert.ok(!URL_RE.test(text), `${what}: it shows the PR URL before the approval: ${text}`);
// goesOn(s, r, what): the Stop hook tells the model to go on with the procedure of this approval: no echo, no
// PR URL; a plan is sent to its gate, a release to its skill, with bin/pr-link never named as the first act.
function goesOn(s, r, what) {
  J.continues(r, what);
  const t = J.reasonOf(r);
  assert.ok(!J.sentinelIn(s, t), `${what}: the sentinel must not be asked for; ${J.show(r)}`);
  if (s.kind !== "pr") {
    assert.match(t, /next-step" --gate/, `${what}: the continue does not name the plan's gate command; ${J.show(r)}`);
    return;
  }
  noUrl(t, what);
  const skill = t.indexOf("/get-release-approval");
  assert.ok(skill >= 0, `${what}: the continue does not name /get-release-approval; ${J.show(r)}`);
  const link = t.indexOf("bin/pr-link");
  assert.ok(link < 0 || skill < link, `${what}: bin/pr-link is named before the release procedure; ${J.show(r)}`);
}
// givesLine / holdsLine: bin/pr-link prints the present `pr:` line, or one `pr-link:` reason without any URL.
function givesLine(s, r, what) {
  assert.strictEqual(r.rc, 0, `${what}: ${r.err}`);
  assert.ok(r.out.split(/\r?\n/).includes(X.F.prLine(X.headOf(s))), `${what}: no present pr: line; ${r.out} ${r.err}`);
}
function holdsLine(r, what) {
  assert.strictEqual(r.rc, 0, `${what}: ${r.err}`);
  noUrl(r.out + r.err, what);
  assert.match(r.out, /^pr-link: \S/m, `${what}: no pr-link: reason; ${r.out} ${r.err}`);
  assert.doesNotMatch(r.out, /unknown argument/, what);
}

module.exports = { append, call, answer, item, launch, noteText, notify, stopTask, REJECTED, COMMENTED, result, reject, echoAgain, pmScene, suspend, auditOf,
  prLink, noUrl, goesOn, givesLine, holdsLine };

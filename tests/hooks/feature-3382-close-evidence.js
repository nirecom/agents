#!/usr/bin/env node
"use strict";
// Tests: bin/session-close-complete.js, hooks/workflow-state/record-step-verdict/close-marks.js, hooks/lib/workflow-driver-commands.js
// Tags: TL2, session-close, final-report, transcript-evidence, command-parsing, table-driven, scope:issue-specific, pwsh-not-required
// #3382: a remaining step of the close counts as done only when the main conversation really ran its command and
// the run ended; a command that merely mentions it does not count. The closing CLI finds its own call the same way.
// TL3 gap (what this test does NOT catch):
// - the tool_result texts a future Claude Code writes for a denied or failed command
// Closest-to-action mitigation: the CLI runs as a child process on transcripts with today's result forms.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

// The program path and the arguments after it, per remaining step; `wrong` differs in the arguments only.
const STEPS = {
  "pm-notify": { program: "bin/pm-notify", args: () => "close", wrong: () => "next" },
  "pm-instructions": { program: "bin/pm-instructions", args: () => "--timing after-final-report", wrong: () => "--timing session-start" },
  "worktree-notes-triage": {
    program: "bin/worktree-notes-triage.js",
    args: (sid) => `resolve --caller session-close --session-id "${sid}"`,
    wrong: (sid) => `resolve --caller worktree-end --session-id "${sid}"`,
  },
};
const NAMES = Object.keys(STEPS);
const DONE = ["complete", "complete"];
const OPEN = ["pending", "pending"];

const quotedAll = (p, a) => `node "$AGENTS_MAIN_ROOT/${p}" ${a}`;
const quotedVar = (p, a) => `node "$AGENTS_MAIN_ROOT"/${p} ${a}`;
const ACCEPTED = [
  ["whole path quoted", (sid, s) => V.call(sid, quotedAll(s.program, s.args(sid)))],
  ["variable quoted", (sid, s) => V.call(sid, quotedVar(s.program, s.args(sid)))],
  ["inside bash -c", (sid, s) => V.call(sid, `bash -c '${quotedVar(s.program, s.args(sid))}'`)],
  ["ended with exit 1", (sid, s) => V.call(sid, quotedAll(s.program, s.args(sid)), { result: "exit1" })],
];
const REJECTED = [
  ["not called", () => {}],
  ["named by rg", (sid, s) => V.call(sid, `rg -n "${s.program} ${s.args(sid).replace(/"/g, "")}" skills`)],
  ["named by grep", (sid, s) => V.call(sid, `grep -rn '${quotedVar(s.program, s.args(sid))}' skills`)],
  ["named by echo", (sid, s) => V.call(sid, `echo ${quotedAll(s.program, s.args(sid))}`)],
  ["named by cat", (sid, s) => V.call(sid, `cat "$AGENTS_MAIN_ROOT/${s.program}" ${s.args(sid)}`)],
  ["other arguments", (sid, s) => V.call(sid, quotedAll(s.program, s.wrong(sid)))],
  ["denied by a hook", (sid, s) => V.call(sid, quotedAll(s.program, s.args(sid)), { result: "hook" })],
  ["denied by the user", (sid, s) => V.call(sid, quotedAll(s.program, s.args(sid)), { result: "permission" })],
  ["no tool_result", (sid, s) => V.call(sid, quotedAll(s.program, s.args(sid)), { result: "none" })],
  ["called by a subagent", (sid, s) => V.call(sid, quotedAll(s.program, s.args(sid)), { extra: { isSidechain: true } })],
];

// close(name, record) — a shown report, the other two steps done, and `name` recorded by `record`.
function close(name, record) {
  const sid = V.newSession("ev");
  V.display(sid);
  V.runLeftovers(sid, [name]);
  record(sid, STEPS[name]);
  return { sid, r: V.complete(sid) };
}

caseBegin("evidence-ran-and-ended", "hooks/lib/workflow-driver-commands.js");
for (const name of NAMES) {
  test(`${name}: a command that ran and ended settles the step`, () => {
    for (const [label, record] of ACCEPTED) {
      const { sid, r } = close(name, record);
      assert.strictEqual(r.rc, 0, `${name}, ${label}: rc 0: ${r.out} ${r.err}`);
      assert.deepStrictEqual(V.marks(sid), DONE, `${name}, ${label}: both marks`);
    }
  });
}
caseEnd();

caseBegin("evidence-not-an-ended-run", "hooks/lib/workflow-driver-commands.js");
for (const name of NAMES) {
  test(`${name}: a mention, another call, a denied or unfinished call does not settle the step`, () => {
    for (const [label, record] of REJECTED) {
      const { sid, r } = close(name, record);
      assert.strictEqual(r.rc, 3, `${name}, ${label}: exit 3: ${r.out} ${r.err}`);
      assert.ok(`${r.out}${r.err}`.includes(name), `${name}, ${label}: the refusal names the step: ${r.out} ${r.err}`);
      assert.deepStrictEqual(V.marks(sid), OPEN, `${name}, ${label}: no mark`);
    }
  });
}
caseEnd();

caseBegin("evidence-powershell-call", "hooks/workflow-state/record-step-verdict/close-marks.js");
test("a PowerShell call is evidence like a Bash call", () => {
  const { sid, r } = close("pm-notify", (s, step) => V.call(s, quotedAll(step.program, step.args(s)), { tool: "PowerShell" }));
  assert.strictEqual(r.rc, 0, `rc 0: ${r.out} ${r.err}`);
  assert.deepStrictEqual(V.marks(sid), DONE);
});
caseEnd();

caseBegin("evidence-open-notification", "hooks/workflow-state/record-step-verdict/close-marks.js");
test("a notification left unsettled in the state keeps pm-notify open, and the check does not take it out", () => {
  const sid = V.newSession("ev-note");
  const note = { id: "n-1", point: "session-close", issue: "example/repo#1", at: V.now(), from_session: sid, result: "pending" };
  V.F.setTop(sid, { pm_notifications: [note] });
  V.display(sid);
  V.runLeftovers(sid);
  const r = V.complete(sid);
  assert.strictEqual(r.rc, 3, `exit 3: ${r.out} ${r.err}`);
  assert.deepStrictEqual(V.marks(sid), OPEN);
  assert.deepStrictEqual(V.F.raw(sid).pm_notifications, [note], "the notification is still there");
});
caseEnd();

caseBegin("evidence-own-call", "bin/session-close-complete.js");
test("the CLI finds its own open call and refuses an unshown report; a search for its name is not that call", () => {
  const unshown = (tag) => {
    const sid = V.newSession(tag);
    V.register(sid);
    V.say(sid, "The report is ready.");
    V.runLeftovers(sid);
    return sid;
  };
  const real = unshown("own-real");
  assert.strictEqual(V.complete(real).rc, 3, "own call in the transcript: refused");
  assert.deepStrictEqual(V.marks(real), OPEN);

  const searches = [`rg -n "session-close-complete.js" skills`, `grep -rn 'node "$AGENTS_MAIN_ROOT/bin/session-close-complete.js" --session x' docs`,
    "echo session-close-complete.js"];
  for (const command of searches) {
    const sid = unshown("own-search");
    V.call(sid, command, { result: "none" });
    const r = V.complete(sid, { own: false });
    assert.strictEqual(r.rc, 0, `${command}: treated as a late transcript, not as the own call: ${r.out} ${r.err}`);
    assert.deepStrictEqual(V.marks(sid), DONE, command);
  }
});
test("an earlier finished run of the CLI is not taken for the present call", () => {
  const sid = V.newSession("own-old");
  V.register(sid);
  V.say(sid, "The report is ready.");
  V.runLeftovers(sid);
  V.call(sid, V.completeCommand(sid), { result: "exit3" });
  const r = V.complete(sid, { own: false });
  assert.strictEqual(r.rc, 0, `passed as a late transcript: ${r.out} ${r.err}`);
});
// late(sid, write) — runs the CLI and lets `write` reach the transcript one second into its wait.
function late(sid, write) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(V.F.ROOT, V.COMPLETE), "--session", sid], { cwd: V.base().cwd, env: V.childEnv() });
    let out = "";
    let wrote = false;
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { out += d; });
    const timer = setTimeout(() => { write(); wrote = true; }, 1000);
    child.on("error", reject);
    child.on("close", (rc) => { clearTimeout(timer); resolve({ rc, out, wrote, ms: Date.now() - started }); });
  });
}
test("an own call that reaches the transcript late is found, whatever it says about the display", async () => {
  for (const [name, shownLate, rc, marks] of [["unshown", false, 3, OPEN], ["shown", true, 0, DONE]]) {
    const sid = V.newSession(`own-late-${name}`);
    const body = V.register(sid);
    V.runLeftovers(sid);
    const r = await late(sid, () => {
      if (shownLate) V.say(sid, body);
      V.call(sid, V.completeCommand(sid), { result: "none" });
    });
    assert.ok(r.wrote, `${name}: the CLI was still waiting when the call arrived: ${r.ms} ms ${r.out}`);
    assert.strictEqual(r.rc, rc, `${name}: rc: ${r.out}`);
    assert.deepStrictEqual(V.marks(sid), marks, `${name}: marks`);
  }
});
caseEnd();

"use strict";
// tests/bin/feature-3334-handover-inherit.js
// Tests: hooks/workflow-state/inheritance/adopt.js, hooks/workflow-state/inheritance/apply.js, hooks/pm-session/inherit.js, hooks/pm-session/writer.js, bin/lib/pm-watch/run.js, bin/lib/pm-watch/hint.js, hooks/session-start/pm-inbox.js, bin/resume-session-detect, skills/resume-session/scripts/resume-session-driver.js, hooks/merged-allow-deny.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: what a session-downstream takes over from a ticket: the workflow state, the PM, the watch, and its entry.
// TL3 gap: the first prompt of a real `claude --bg` session, EnterWorktree, and a real permission dialog.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");
const { adopt, status, upstreamAt, untouched, take, removedWorktree, snapshot } = require("./feature-3334-handover-inherit/states");
const W = require("../lib/pm-watch-fixture");

// The driver harness pins its own state directories, so it is loaded by the last cases only.
let driver = null;
const D = () => (driver = driver || require("./feature-3334-handover-inherit/driver-world"));
// The watch fixture points the agents root at an empty tree; the commands run here need the real one.
process.env.AGENTS_MAIN_ROOT = F.P.fwd(F.P.ROOT);
after(() => { if (driver) driver.cleanup(); W.cleanup(); F.cleanup(); });

const { P } = F;
const ENV_FILE = "final-report-env.json";

caseBegin("adopt-after-cleanup", "hooks/workflow-state/inheritance/adopt.js");
test("a delivered session-upstream is taken over in full, its settled cleanup kept and named as inherited", () => {
  const up = upstreamAt("pre_final_report_gate");
  const r = take(up);
  assert.deepStrictEqual([r.ok, r.granularity], [true, "full"], r.error);
  assert.strictEqual(status(r.sid, "cleanup"), "complete");
  assert.strictEqual(status(r.sid, "pre_final_report_gate"), "pending");
  assert.ok(r.inheritance.inherited_steps.includes("cleanup"));
  assert.ok(!r.inheritance.reverted_steps.includes("cleanup"));
});
test("a worktree removed before the ticket was issued does not lower the granularity", () => {
  const wt = removedWorktree("gone-auto");
  const r = take(upstreamAt("pre_final_report_gate", { cwd: wt, worktree: wt }));
  assert.deepStrictEqual([r.ok, r.granularity], [true, "full"], r.error);
});
test("the session-upstream is not aborted by the copy; that waits for the ticket to be established", () => {
  const up = upstreamAt("run_tests");
  const before = JSON.stringify(P.raw(up));
  const r = take(up);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(JSON.stringify(P.raw(up)), before);
});
test("a missing intent file neither refuses nor lowers it", () => {
  const up = upstreamAt("run_tests");
  fs.rmSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${up}-intent.md`));
  const r = take(up);
  assert.deepStrictEqual([r.ok, r.granularity], [true, "full"], r.error);
});
caseEnd();

caseBegin("adopt-refused", "hooks/workflow-state/inheritance/adopt.js");
test("a checkout that is not the one of the ticket fails, and nothing is written", () => {
  const other = F.under("other-repo");
  F.git(other, "init", "-q");
  const into = untouched();
  const before = JSON.stringify(P.raw(into));
  const r = take(upstreamAt("run_tests"), { into, checkout: other });
  assert.strictEqual(r.ok, false);
  assert.ok(r.error);
  assert.strictEqual(JSON.stringify(P.raw(into)), before);
});
test("a session-downstream that recorded its own work is still refused", () => {
  const into = F.workflowAt("outline");
  const r = take(upstreamAt("run_tests"), { into });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(status(into, "detail"), "pending");
});
caseEnd();

caseBegin("adopt-final-report-env", "hooks/workflow-state/inheritance/adopt.js");
test("final-report-env.json alone is copied from the control directory while final_report is open", () => {
  const up = upstreamAt("pre_final_report_gate");
  F.putControl(up, { PR: "7" }, ENV_FILE);
  F.putControl(up, { compactions: 6 });
  F.putControl(up, { x: 1 }, "session-close-gate.json");
  const { sid } = take(up);
  assert.deepStrictEqual(F.getControl(sid, ENV_FILE), { PR: "7" });
  assert.deepStrictEqual(F.getControl(sid, "session-close-gate.json"), {});
  assert.strictEqual(F.getControl(sid).compactions, undefined);
});
test("with final_report settled it is not copied; without the file the adoption still succeeds", () => {
  const up = upstreamAt("none-left");
  F.putControl(up, { PR: "7" }, ENV_FILE);
  const done = take(up);
  assert.strictEqual(done.ok, true, done.error);
  assert.deepStrictEqual(F.getControl(done.sid, ENV_FILE), {});
  const none = take(upstreamAt("pre_final_report_gate"));
  assert.strictEqual(none.ok, true, none.error);
  assert.deepStrictEqual(F.getControl(none.sid, ENV_FILE), {});
});
caseEnd();

caseBegin("adopt-by-hand-unchanged", "hooks/workflow-state/inheritance/apply.js");
test("by hand: delivered is refused, a removed worktree lowers it, and the session-upstream is aborted", () => {
  assert.strictEqual(adopt({ downstreamSid: untouched(), upstreamSid: upstreamAt("pre_final_report_gate") }).ok, false);
  const wt = removedWorktree("gone-hand");
  const r = adopt({ downstreamSid: untouched(), upstreamSid: upstreamAt("run_tests", { cwd: wt, worktree: wt }) });
  assert.strictEqual(r.ok, true, r.error);
  assert.notStrictEqual(r.granularity, "full");
  assert.strictEqual(r.session_upstream_aborts[0].recorded, true);
});
test("by hand: a settled cleanup goes back to pending and final-report-env.json stays behind", () => {
  const up = upstreamAt("run_tests");
  P.io().markStep(up, "cleanup", "complete");
  F.putControl(up, { PR: "7" }, ENV_FILE);
  const sid = untouched();
  const r = adopt({ downstreamSid: sid, upstreamSid: up });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(status(sid, "cleanup"), "pending");
  assert.ok(!r.inheritance.inherited_steps.includes("cleanup"));
  assert.deepStrictEqual(F.getControl(sid, ENV_FILE), {});
});
caseEnd();

// pmPair() -> [a PM session holding one issue, an untouched session].
function pmPair() {
  const { sid } = W.pmSession({ since: F.iso(F.T0 - 60 * F.MIN) });
  return [sid, untouched()];
}
const typed = (sid, args) => F.load("hooks/pm-session/writer.js").runPmWriter({ session_id: sid, prompt: `/resume-session ${args}`, cwd: F.REPO }, {});

caseBegin("pm-writer-ticket", "hooks/pm-session/writer.js");
test("a typed /resume-session with a ticket writes nothing; without one it inherits as before", () => {
  const [up, down] = pmPair();
  const t = F.putTicket({ session_type: "pm", upstream: { sid: up } });
  const before = [P.raw(up), P.raw(down)];
  const r = typed(down, `--from ${up} --ticket ${t.ticket_id}`);
  assert.ok(!r.block, r.block);
  assert.deepStrictEqual([P.raw(up), P.raw(down)], before);
  assert.ok(!typed(down, `--from ${up}`).block);
  assert.strictEqual(P.raw(down).pm.upstream_session_id, up);
});
caseEnd();

caseBegin("pm-undo-inherit", "hooks/pm-session/inherit.js");
test("undoing the inheritance makes the session-upstream the current generation again", () => {
  const [up, down] = pmPair();
  const before = P.raw(up).pm;
  const { inherit, undoInherit } = F.load("hooks/pm-session/inherit.js");
  const { isCurrentGeneration } = F.load("hooks/pm-session/scan.js");
  assert.ok(inherit(down, `--from ${up}`, Date.now(), { session_id: down, cwd: F.REPO }, {}));
  assert.deepStrictEqual([isCurrentGeneration(up), isCurrentGeneration(down)], [false, true]);
  undoInherit({ from: up, to: down });
  assert.ok(!P.raw(down).pm);
  assert.deepStrictEqual(P.raw(up).pm, before);
  assert.strictEqual(isCurrentGeneration(up), true);
});
test("a PM the session-downstream did not take from that session is left alone", () => {
  const [up] = pmPair();
  const own = W.pmSession({ issues: [4102] }).sid;
  const before = [P.raw(up), P.raw(own)];
  F.load("hooks/pm-session/inherit.js").undoInherit({ from: up, to: own });
  assert.deepStrictEqual([P.raw(up), P.raw(own)], before);
});
caseEnd();

// stalledPm() -> {sid, id, now} of a PM whose one workflow session has been silent for 61 minutes.
function stalledPm() {
  W.fresh();
  F.clearTickets();
  const now = Date.now();
  const pm = W.pmSession();
  W.say(W.worker({ pmId: pm.id }), now - 61 * W.MIN);
  return Object.assign(pm, { now });
}
const stalls = (pm) => (W.hasRecord(pm.id) ? W.record(pm.id).stalls : {});
const settleAs = (id, over) => fs.writeFileSync(F.ticketFile(id), JSON.stringify(Object.assign(F.getTicket(id), over)));

caseBegin("watch-held-by-ticket", "bin/lib/pm-watch/run.js");
test("while the own ticket is issued nothing is recorded or alerted; its end lets the alert out a minute later", async () => {
  for (const [name, after2] of [["cancelled", (t) => settleAs(t.ticket_id, { status: "cancelled" })], ["deadline passed", null]]) {
    const pm = stalledPm();
    const t = F.putTicket({ session_type: "pm", upstream: { sid: pm.sid } }, { issuedAt: pm.now });
    const r = await W.watch(pm.sid, { now: pm.now, onSleep: (run, i) => {
      assert.strictEqual(run.out, "", name);
      if (i <= 2) assert.deepStrictEqual(stalls(pm), {}, name);
      if (i === 2 && after2) after2(t);
    } });
    assert.strictEqual(W.only(r, "STALLED").length, 1, name);
    assert.ok(r.slept >= (after2 ? 2 : 5) * W.MIN && r.slept <= (after2 ? 3 : 6) * W.MIN, `${name}: ${r.slept}`);
  }
});
test("no ticket, another session's, an expired, a settled or a broken one: the alert comes at once", async () => {
  const put = {
    none: () => {},
    other: (pm) => F.putTicket({ session_type: "pm" }, { issuedAt: pm.now }),
    expired: (pm) => F.putTicket({ session_type: "pm", upstream: { sid: pm.sid } }, { issuedAt: pm.now - 10 * W.MIN }),
    settled: (pm) => F.putTicket({ session_type: "pm", status: "cancelled", upstream: { sid: pm.sid } }, { issuedAt: pm.now }),
    broken: (pm) => fs.writeFileSync(F.ticketFile(F.putTicket({ upstream: { sid: pm.sid } }, { issuedAt: pm.now }).ticket_id), "{"),
  };
  for (const [name, write] of Object.entries(put)) {
    const pm = stalledPm();
    write(pm);
    const r = await W.watch(pm.sid, { now: pm.now });
    assert.strictEqual(W.only(r, "STALLED").length, 1, name);
    assert.strictEqual(r.slept, 0, name);
  }
});
test("once established, the watch of the session-downstream reports it", async () => {
  const pm = stalledPm();
  const up = F.nextSid();
  F.putTicket({ session_type: "pm", status: "established", upstream: { sid: up }, downstream: { sid: pm.sid } }, { issuedAt: pm.now });
  assert.strictEqual(W.only(await W.watch(pm.sid, { now: pm.now }), "STALLED").length, 1);
});
caseEnd();

caseBegin("watch-command", "bin/lib/pm-watch/hint.js");
test("one constant names the command that starts the watch, and the alert repeats it", () => {
  const { WATCH_COMMAND } = F.load("bin/lib/pm-watch/hint.js");
  assert.strictEqual(WATCH_COMMAND, 'node "$AGENTS_MAIN_ROOT/bin/pm-watch" run');
  assert.strictEqual(W.NEXT_COMMAND, `NEXT_COMMAND=${WATCH_COMMAND}`);
});
test("the SessionStart of a restarted PM asks for the watch, unless one runs", () => {
  const { pmInboxLines } = F.load("hooks/session-start/pm-inbox.js");
  const asks = (sid) => pmInboxLines(sid, 0).some((l) => l.includes('bin/pm-watch" run'));
  W.fresh();
  const pm = W.pmSession();
  assert.strictEqual(asks(pm.sid), true);
  W.seedRecord(pm.id, { registration: W.registration(pm.sid, { cli: { pid: W.OTHER_PID } }), next_at: Date.now() + 10 * W.MIN });
  assert.strictEqual(asks(pm.sid), false);
});
caseEnd();

caseBegin("detect-check", "bin/resume-session-detect");
test("--check passes a usable ticket and refuses any other with a reason; neither writes", () => {
  const up = upstreamAt("run_tests");
  const down = untouched();
  const good = F.putTicket({ upstream: { sid: up } }).ticket_id;
  const of = (over, o) => F.putTicket(Object.assign({ upstream: { sid: up } }, over), o).ticket_id;
  const broken = of({});
  fs.writeFileSync(F.ticketFile(broken), "{");
  const check = (ticket, from = up) => F.node("bin/resume-session-detect", ["--from", from, "--ticket", ticket, "--check"], { env: { CLAUDE_CODE_SESSION_ID: down } });
  const before = snapshot();
  const ok = check(good);
  assert.strictEqual(ok.code, 0, ok.err);
  const bad = {
    cancelled: [of({ status: "cancelled" })], expired: [of({}, { issuedAt: F.T0 - 10 * F.MIN })], broken: [broken],
    "another session-upstream": [good, F.nextSid()], unknown: [P.uuid(0xdead)], "no id": ["../x"],
  };
  const withTickets = snapshot();
  for (const [name, args] of Object.entries(bad)) {
    const r = check(...args);
    assert.ok(r.code !== 0, name);
    assert.ok((r.err + r.out).trim() && !/\n\s+at /.test(r.err), `${name}: ${r.err}`);
  }
  assert.deepStrictEqual(snapshot(), withTickets);
  for (const [file, text] of Object.entries(before)) assert.strictEqual(withTickets[file], text, file);
});
caseEnd();

caseBegin("commands-approved", "hooks/merged-allow-deny.js");
test("the commands of a handover are approved without a question; a command the guard refuses is not", () => {
  const [up, down, ticket] = [P.uuid(1), F.nextSid(), P.uuid(2)];
  const decide = (command) => {
    const r = F.node("hooks/merged-allow-deny.js", ["--matcher-group", "primary"], { input: { session_id: down, cwd: F.REPO, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } } });
    return r.json && (r.json.decision || r.json.hookSpecificOutput.permissionDecision);
  };
  for (const command of [
    `node "$AGENTS_MAIN_ROOT/bin/session-handover" ready --session ${up}`,
    `node "$AGENTS_MAIN_ROOT/bin/resume-session-detect" --from ${up} --ticket ${ticket} --check`,
    `node "$AGENTS_MAIN_ROOT/bin/resume-session-detect" --from ${up} --ticket ${ticket}`,
  ]) assert.ok(["approve", "allow"].includes(decide(command)), command);
  assert.ok(!["approve", "allow"].includes(decide("git push --force origin main")));
});
caseEnd();

caseBegin("driver-ticket", "skills/resume-session/scripts/resume-session-driver.js");
test("--at ticket checks the ticket, then adopts with it", () => D().adoptsInPlace());
test("--at ticket enters a live linked worktree first and keeps the ticket", () => D().entersFirst());
test("--at ticket stops with the reason of a failed check, before anything else runs", () => D().stopsOnCheck());
test("--at ticket takes only a session id and a ticket id", () => D().refusesInput());
caseEnd();

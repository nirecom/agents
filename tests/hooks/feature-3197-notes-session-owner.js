"use strict";
// tests/hooks/feature-3197-notes-session-owner.js
// Tests: hooks/lib/notes-session-owner.js, hooks/lib/resolve-workflow-session-id.js, hooks/postuse-native-worktree-record.js, hooks/workflow-state/inheritance/adopt.js, skills/worktree-end/scripts/worktree-end-driver.js, skills/supervisor-report/scripts/supervisor-report-driver.js
// Tags: TL2, scope:issue-specific, issue-3197, session-handover, worktree-notes
//
// #3197: a `Session-ID:` line that names a session-upstream stands for the session-downstream that took over its worktree.
// The two readers written in bash are in feature-3197-notes-session-scripts.sh.
// TL3 gap: a real EnterWorktree, and a /session-close run by a session-downstream from end to end.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const F = require("../lib/session-handover-fixture");

const { P } = F;
// The worktree-end fixture pins its own state directories, so it is loaded by the last case only.
let end = null;
after(() => { if (end) end.E.W.cleanup(); F.cleanup(); });

let made = 0;
// worktree(notedSid) -> the path of a linked worktree whose notes name that session.
function worktree(notedSid) {
  const wt = P.fwd(path.join(F.TMP, `wt-${made += 1}`));
  F.git(F.REPO, "worktree", "add", "-q", "-b", `b-${made}`, wt);
  fs.writeFileSync(notes(wt), text(notedSid));
  return wt;
}
const notes = (wt) => path.join(wt, "WORKTREE_NOTES.md");
const text = (sid) => `# Notes\nSession-ID: ${sid}\nBranch: x\n\n- Session-ID: is a header\n`;
const noted = (wt) => /^Session-ID: (\S+)$/m.exec(fs.readFileSync(notes(wt), "utf8"))[1];
// descendant(...ancestors) -> sid of a session whose state names them, oldest first.
function descendant(...ancestors) {
  const sid = F.nextSid();
  P.seedState(sid, { ctx: { cwd: F.REPO } });
  P.writeRaw(sid, Object.assign(P.raw(sid), { previous_session_ids: ancestors, first_session_id: ancestors[0], upstream_session_id: ancestors[ancestors.length - 1] }));
  return sid;
}

caseBegin("owner-of-notes", "hooks/lib/notes-session-owner.js");
test("the id of an ancestor answers the current session; any other id answers itself", () => {
  const { ownerOfNotes } = F.load("hooks/lib/notes-session-owner.js");
  const [first, second, other] = [F.nextSid(), F.nextSid(), F.nextSid()];
  const sid = descendant(first, second);
  for (const [line, want] of [[first, sid], [second, sid], [sid, sid], [other, other], [null, null]]) assert.strictEqual(ownerOfNotes(line, sid), want);
});
test("without a usable current session the id of the line stands", () => {
  const { ownerOfNotes } = F.load("hooks/lib/notes-session-owner.js");
  const line = F.nextSid();
  for (const current of [null, "", "../x", F.nextSid()]) assert.strictEqual(ownerOfNotes(line, current), line);
});
caseEnd();

function resolved(wt, sid) {
  const file = P.fwd(path.join(P.ROOT, "hooks/lib/resolve-workflow-session-id.js"));
  const r = spawnSync(process.execPath, ["-e", `process.stdout.write(String(require(${JSON.stringify(file)}).resolveWorkflowSessionId()))`], { cwd: wt, env: Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ID: sid }), encoding: "utf8", timeout: 60000 });
  return r.stdout;
}

caseBegin("reader-resolve-workflow-session-id", "hooks/lib/resolve-workflow-session-id.js");
test("another session still reads the line", () => {
  const up = F.nextSid();
  assert.strictEqual(resolved(worktree(up), F.nextSid()), up);
});
test("in the worktree of a session-upstream the session-downstream is resolved", () => {
  const up = F.nextSid();
  const sid = descendant(up);
  assert.strictEqual(resolved(worktree(up), sid), sid);
});
caseEnd();

const recorded = (sid) => fs.existsSync(F.load("hooks/lib/supervisor-state-writer/shared.js").getStatePath(sid, { forWrite: true }));
function report(wt, sid) {
  const input = path.join(F.TMP, "report.json");
  F.putJson(input, { categories: "workflow",severity: "warning", detail: "fixture", reporter: "fixture" });
  const r = F.node("skills/supervisor-report/scripts/supervisor-report-driver.js", ["--at", "record", "--session", sid, "--input", input], { cwd: wt, env: { CLAUDE_CODE_SESSION_ID: sid } });
  assert.match(r.out, /^ACTION=done$/m, r.out + r.err);
}

caseBegin("reader-supervisor-report", "skills/supervisor-report/scripts/supervisor-report-driver.js");
test("an observation of another session is recorded for the session of the line", () => {
  const up = F.nextSid();
  report(worktree(up), F.nextSid());
  assert.strictEqual(recorded(up), true);
});
test("an observation made in the worktree of a session-upstream is recorded for the session-downstream", () => {
  const up = F.nextSid();
  const sid = descendant(up);
  report(worktree(up), sid);
  assert.deepStrictEqual([recorded(sid), recorded(up)], [true, false]);
});
caseEnd();

// adoptInto(up, more) -> the sid that adopted it.
function adoptInto(up, more) {
  const sid = F.nextSid();
  P.seedState(sid, { ctx: { cwd: F.REPO } });
  const r = F.load("hooks/workflow-state/inheritance/adopt.js").adoptState(Object.assign({ downstreamSid: sid, upstreamSid: up }, more));
  assert.strictEqual(r.ok, true, r.error);
  return sid;
}
function atWorkIn() {
  const up = F.nextSid();
  const wt = worktree(up);
  F.workflowAt("run_tests", { sid: up, cwd: wt, worktree: wt });
  return { up, wt };
}

caseBegin("line-rewritten-on-adoption", "hooks/workflow-state/inheritance/adopt.js");
test("an adoption by hand rewrites the line of that worktree alone and nothing else in the notes", () => {
  const { up, wt } = atWorkIn();
  const other = worktree(F.nextSid());
  const before = fs.readFileSync(notes(other), "utf8");
  const sid = adoptInto(up);
  assert.strictEqual(fs.readFileSync(notes(wt), "utf8"), text(sid));
  assert.strictEqual(fs.readFileSync(notes(other), "utf8"), before);
});
test("an automatic adoption leaves the line until the ticket is established", () => {
  const { up, wt } = atWorkIn();
  adoptInto(up, { handover: { checkout: F.REPO } });
  assert.strictEqual(noted(wt), up);
});
test("the session-upstream stays among the observed sessions after its line is gone", () => {
  const { up, wt } = atWorkIn();
  const sid = adoptInto(up);
  assert.strictEqual(noted(wt), sid);
  const { sids, complete } = F.load("hooks/lib/active-session-ids.js").observeActiveSessionIds({ sessionId: sid });
  assert.strictEqual(complete, true);
  assert.ok(sids.has(up) && sids.has(sid));
});
caseEnd();

function enter(sid, wt) {
  const r = F.node("hooks/postuse-native-worktree-record.js", [], { input: { hook_event_name: "PostToolUse", tool_name: "EnterWorktree", session_id: sid, cwd: wt, tool_input: { path: wt } }, cwd: wt, env: { CLAUDE_CODE_SESSION_ID: sid } });
  assert.strictEqual(r.code, 0, r.err);
  return r;
}
const guides = (r, sid) => Boolean(r.json) && r.json.hookSpecificOutput.additionalContext.includes(`/resume-session --from ${sid}`);
// keptWithGuide(up, wt): a fresh session enters, the line stays, up is not taken as an ancestor, and the way to take over is told.
function keptWithGuide(up, wt) {
  const sid = fresh();
  const r = enter(sid, wt);
  assert.strictEqual(noted(wt), up);
  assert.ok(!(P.raw(sid).previous_session_ids || []).includes(up));
  assert.ok(guides(r, up), r.out + r.err);
}
function fresh() {
  const sid = F.putSession(F.nextSid());
  P.seedState(sid, { ctx: { cwd: F.REPO } });
  return sid;
}

caseBegin("line-rewritten-on-entry", "hooks/postuse-native-worktree-record.js");
test("a session that enters the worktree of its ancestor takes the line", () => {
  const { up, wt } = atWorkIn();
  const sid = F.putSession(descendant(up));
  const r = enter(sid, wt);
  assert.strictEqual(noted(wt), sid);
  assert.strictEqual(r.out, "");
});
test("one that enters directly after the session of the line ended becomes its successor, without its steps", () => {
  const { up, wt } = atWorkIn();
  const sid = fresh();
  const first = P.raw(sid).first_session_id;
  const r = enter(sid, wt);
  assert.strictEqual(r.out, "");
  assert.strictEqual(noted(wt), sid);
  const st = P.raw(sid);
  assert.deepStrictEqual(st.previous_session_ids, [up]);
  assert.strictEqual(st.first_session_id, first);
  assert.strictEqual(P.io().readState(sid).steps.outline.status, "pending");
});
test("while the session of the line runs, or may run, nothing changes", () => {
  const unreadable = () => { F.dropSessions(); fs.writeFileSync(path.join(F.CFG, "sessions"), ""); };
  for (const alive of [F.putSession, unreadable]) {
    const { up, wt } = atWorkIn();
    const sid = fresh();
    alive(up);
    const r = enter(sid, wt);
    assert.strictEqual(noted(wt), up);
    assert.ok(!(P.raw(sid).previous_session_ids || []).includes(up));
    assert.ok(guides(r, up), r.out + r.err);
  }
  F.dropSessions();
});
test("an ended session whose state points at another worktree keeps the line, and the takeover command is told", () => {
  const up = F.nextSid();
  const wt = worktree(up);
  const elsewhere = worktree(F.nextSid());
  F.workflowAt("run_tests", { sid: up, cwd: elsewhere, worktree: elsewhere });
  keptWithGuide(up, wt);
});
test("an id found only on the line, with no state, keeps the line, and the takeover command is told", () => {
  const up = F.nextSid();
  keptWithGuide(up, worktree(up));
});
test("a line whose value is not a session id stays, and nothing is told", () => {
  const value = "x;$(id)";
  const wt = worktree(value);
  const r = enter(fresh(), wt);
  assert.strictEqual(noted(wt), value);
  assert.strictEqual(r.out, "");
});
caseEnd();

caseBegin("worktree-end-session", "skills/worktree-end/scripts/worktree-end-driver.js");
test("worktree-end captures the environment for the session it was called with, whatever the line says", () => {
  end = require("../skills/feature-3331-drivers-release/worktree-end");
  fs.writeFileSync(notes(end.X.repo.wt), text("sid-other"));
  end.expectList(end.backedUp().r, [...end.captured("<sid>"), ...end.toRemove("<sid>")]);
});
caseEnd();

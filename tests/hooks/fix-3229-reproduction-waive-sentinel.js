"use strict";
// tests/hooks/fix-3229-reproduction-waive-sentinel.js
// Tests: hooks/workflow-mark/reproduction-waive-handler.js, hooks/lib/sentinel-patterns.js, hooks/workflow-mark.js, settings.json, hooks/lib/askuser-dialog-levels.json
// Tags: TL2, fix-3229, hooks, sentinel, workflow-mark, reproduction-waived, adversarial, ask-rule, scope:issue-specific, pwsh-not-required
// #3229 D4 (plan S9): `echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: <reason>>>"` records the reason as a
// step annotation and points at `reproduction-evidence disclose`; an empty or malformed form is
// UNAPPLIED with the state unchanged. The sentinel is an ask rule (never allow), and the dialog
// that leads to it, `reproduction-evidence.waive`, is level high.
// TL3 gap: the AskUserQuestion dialog itself is not exercised; the ask rule's real permission prompt
// runs in tests/hooks/TL3-hook-merge-condition-sentinel-ask.js (RUN_TL3=on).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../lib/worktree-leftover-fixture");

const HANDLER_REL = "hooks/workflow-mark/reproduction-waive-handler.js";
const restore = isolate();
delete process.env.CLAUDE_PROJECT_DIR;
const BASE = F.makeBase("f3229wv-");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(BASE, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
process.chdir(os.tmpdir());
process.on("exit", () => { restore(); fs.rmSync(BASE, { recursive: true, force: true }); });

const SP = () => require(F.rel("hooks/lib/sentinel-patterns.js"));
const sentinel = (reason) => `echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: ${reason}>>"`;
const REASON = "no lab hardware to reproduce the crash";
let n = 0;
function seed() {
  const sid = `s3229wv-${++n}`;
  const SIO = F.io();
  SIO.writeState(sid, SIO.createInitialState(sid, { cwd: BASE, git_branch: "fix/3229-waive" }));
  return sid;
}
const stepsOf = (sid) => JSON.stringify((F.io().readState(sid) || {}).steps || {});
function drive(sid, cmd) {
  const handle = F.need(HANDLER_REL, "handle");
  const msgs = [];
  const unapplied = [];
  const handled = handle({
    cmd, sessionId: sid, repoCwd: BASE, toolCwd: BASE,
    pushMessage: (m) => msgs.push(m), pushUnapplied: (m) => unapplied.push(m),
  });
  return { handled, msgs, unapplied };
}
const lookslike = (M) => M.REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE || M.REPRODUCTION_UNVERIFIED_ACCEPTED_LOOKSLIKE_RE;

caseBegin("DQ regex accepts the well-formed waiver and rejects malformed ones", "hooks/lib/sentinel-patterns.js");
test("S9: REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ accept / reject table", () => {
  const M = SP();
  const re = M.REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ;
  assert.ok(re instanceof RegExp, "REPRODUCTION_UNVERIFIED_ACCEPTED_RE_DQ is exported");
  assert.ok(lookslike(M) instanceof RegExp, "a REPRODUCTION_UNVERIFIED_ACCEPTED LOOKSLIKE regex is exported");
  const ok = sentinel(REASON);
  const m = re.exec(ok);
  assert.ok(m && m[1].trim() === REASON, `captures the reason: ${JSON.stringify(m)}`);
  assert.equal(M.isSentinel(ok), true, "isSentinel");
  assert.equal(M.isStrictSentinel(ok), true, "isStrictSentinel");
  const rejects = {
    "no payload": 'echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED>>"',
    "dollar paren": sentinel("$(evil)"),
    "backtick": sentinel("`evil`"),
    "semicolon": sentinel("a; rm -f b"),
    "pipe": sentinel("a | cat"),
    "ampersand": sentinel("a & b"),
    "redirect": sentinel("a > /tmp/x"),
    "and-chain after": `${sentinel("r")} && rm -f /tmp/x`,
    "chain before": `rm -f /tmp/x && ${sentinel("r")}`,
  };
  for (const [label, cmd] of Object.entries(rejects)) {
    assert.equal(re.test(cmd), false, `regex rejects: ${label}`);
    assert.equal(M.isStrictSentinel(cmd), false, `isStrictSentinel rejects: ${label}`);
  }
  assert.equal(lookslike(M).test('echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED>>"'), true, "LOOKSLIKE catches the bare form");
  assert.equal(M.isSentinel('echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED>>"'), true, "isSentinel sees the bare form (UNAPPLIED path)");
});
caseEnd();

caseBegin("a well-formed waiver records the reason and points at disclose", "hooks/workflow-mark/reproduction-waive-handler.js");
test("S9: the reason lands in a step annotation; the message names reproduction-evidence disclose", () => {
  const sid = seed();
  assert.ok(!stepsOf(sid).includes(REASON), "reason absent before");
  const r = drive(sid, sentinel(REASON));
  assert.equal(r.handled, true, JSON.stringify(r));
  assert.deepEqual(r.unapplied, [], JSON.stringify(r));
  assert.ok(stepsOf(sid).includes(REASON), `reason recorded in the projected steps: ${stepsOf(sid).slice(0, 800)}`);
  assert.ok(r.msgs.join("\n").includes("reproduction-evidence disclose"), `message guides to disclose: ${JSON.stringify(r.msgs)}`);
});
caseEnd();

caseBegin("an empty or malformed waiver is UNAPPLIED and writes nothing", "hooks/workflow-mark/reproduction-waive-handler.js");
test("S9: bare, blank-reason and metacharacter forms leave the state unchanged", () => {
  const forms = {
    "bare": 'echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED>>"',
    "blank reason": 'echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED:    >>"',
    "empty after colon": 'echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: >>"',
    "semicolon reason": sentinel("a; b"),
    "backtick reason": sentinel("`x`"),
  };
  for (const [label, cmd] of Object.entries(forms)) {
    const sid = seed();
    const before = stepsOf(sid);
    const r = drive(sid, cmd);
    assert.equal(r.handled, true, `${label}: handled: ${JSON.stringify(r)}`);
    assert.ok(r.unapplied.length > 0, `${label}: UNAPPLIED: ${JSON.stringify(r)}`);
    assert.deepEqual(r.msgs, [], `${label}: no applied message`);
    assert.equal(stepsOf(sid), before, `${label}: state unchanged`);
  }
});
caseEnd();

caseBegin("a waiver without a session id is UNAPPLIED", "hooks/workflow-mark/reproduction-waive-handler.js");
test("S9: no sessionId -> UNAPPLIED naming session_id", () => {
  const r = drive("", sentinel(REASON));
  assert.equal(r.handled, true, JSON.stringify(r));
  assert.ok(r.unapplied.join("\n").includes("session_id"), JSON.stringify(r));
  assert.deepEqual(r.msgs, [], "no applied message");
});
caseEnd();

caseBegin("an unrelated command is not claimed by the waiver handler", "hooks/workflow-mark/reproduction-waive-handler.js");
test("S9: the handler returns false for another sentinel", () => {
  const sid = seed();
  const before = stepsOf(sid);
  const r = drive(sid, 'echo "<<WORKFLOW_ABORT_ACCEPTED: r>>"');
  assert.equal(r.handled, false, JSON.stringify(r));
  assert.equal(stepsOf(sid), before, "state unchanged");
});
caseEnd();

caseBegin("the retired WORKFLOW_REPRODUCTION_WAIVED form is not a sentinel and records nothing", "hooks/workflow-mark/reproduction-waive-handler.js");
test("S9: the old waiver name is not claimed, not a sentinel, and writes no reproduction_waiver", () => {
  const sid = seed();
  const before = stepsOf(sid);
  const old = `echo "<<WORKFLOW_REPRODUCTION_WAIVED: ${REASON}>>"`;
  assert.equal(SP().isSentinel(old), false, "isSentinel rejects the old name");
  const r = drive(sid, old);
  assert.equal(r.handled, false, JSON.stringify(r));
  assert.deepEqual(r.msgs, [], "no applied message");
  assert.equal(stepsOf(sid), before, "state unchanged");
  assert.ok(!stepsOf(sid).includes("reproduction_waiver"), "no reproduction_waiver annotation");
});
caseEnd();

caseBegin("the waiver handler is registered before markStepHandler", "hooks/workflow-mark.js");
test("S9: workflow-mark.js lists reproduction-waive-handler in HANDLERS before markStepHandler", () => {
  const src = fs.readFileSync(F.rel("hooks/workflow-mark.js"), "utf8");
  const req = /const (\w+) = require\("\.\/workflow-mark\/reproduction-waive-handler(?:\.js)?"\)/.exec(src);
  assert.ok(req, "reproduction-waive-handler is required");
  const list = /const HANDLERS = \[([\s\S]*?)\];/.exec(src);
  assert.ok(list, "HANDLERS array found");
  const names = list[1].replace(/\/\/.*$/gm, "").split(/[\s,]+/).filter(Boolean);
  const at = names.indexOf(req[1]);
  assert.ok(at !== -1, `${req[1]} is in HANDLERS`);
  assert.ok(at < names.indexOf("markStepHandler"), "before markStepHandler");
});
caseEnd();

caseBegin("settings.json asks for the waiver sentinel and never allows it", "settings.json");
test("S9: the ask list carries the rule; the allow list does not", () => {
  const rule = 'Bash(echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: *>>")';
  const perms = JSON.parse(fs.readFileSync(F.rel("settings.json"), "utf8")).permissions || {};
  assert.ok((perms.ask || []).includes(rule), "ask carries the rule");
  assert.ok(!(perms.allow || []).some((r) => r.includes("WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED")), "allow does not");
  assert.ok(!(perms.ask || []).some((r) => r.includes("WORKFLOW_REPRODUCTION_WAIVED")), "ask carries no retired WORKFLOW_REPRODUCTION_WAIVED rule");
});
caseEnd();

caseBegin("the waiver dialog is registered at level high", "hooks/lib/askuser-dialog-levels.json");
test("S9: askuser-dialog-levels.json has reproduction-evidence.waive with level high", () => {
  const doc = JSON.parse(fs.readFileSync(F.rel("hooks/lib/askuser-dialog-levels.json"), "utf8"));
  const hits = (doc.dialogs || []).filter((d) => d && d.id === "reproduction-evidence.waive");
  assert.equal(hits.length, 1, "exactly one entry");
  assert.equal(hits[0].level, "high", JSON.stringify(hits[0]));
  assert.ok(typeof hits[0].reason === "string" && hits[0].reason.trim() !== "", "carries a reason");
});
caseEnd();

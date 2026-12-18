"use strict";
// Tests: hooks/lib/stop-block-priority.js, hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js
// Tags: TL2, hooks, stop-hook, c4, c2, jev, supervisor-guard, premature-stop, exemption, presentation-record, pending-presentation, stop-priority, scope:issue-specific
// #2935 S8: while a presentation awaits its sentinel (an unspent awaitsSentinel record of the current
// prompt turn, or the current member's awaiting receipt not yet continued) the confirm guard's continue outranks the
// other Stop blockers: premature-stop (C4, and Jev under it) and the supervisor-guard yield — no
// block, no state change. Without a pending presentation they block exactly as before.
// TL3 gap (what this test does NOT catch):
// - Claude Code running all Stop hooks of one turn in parallel and choosing among their blocks
// Closest-to-action mitigation: each hook runs as a real child on a Stop stdin payload; the record
// and receipt files are seeded in the planned schema (presentation-record.js is not written yet).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { after, test } = require("node:test");
const X = require("./feature-2698-supervisor/fixture");

const restore = isolate();
process.env.CONV_LANG = "english";
const ROOT = X.tmpRoot("2935prio");
after(() => { restore(); X.rmRoot(ROOT); });

const C4 = "hooks/stop-premature-stop-guard.js";
const C2 = "hooks/supervisor-guard.js";
let n = 0;
function started(tag) {
  const dir = X.sceneDir(ROOT, `${tag}-${++n}`);
  const sid = `p2935${tag}${n}`;
  X.seedStarted(dir, sid);
  return { dir, sid };
}
function armed(tag) {
  const s = started(tag);
  X.seedSup(s.dir, s.sid, { alert: { alert_armed_at: new Date().toISOString(), alert_phase: "pending" } });
  return s;
}

// A started session (clarify_intent settled) awaits the outline: currentMember is "outline", so the
// pending record is of that member. The release scene settles every step through push_branch, the
// real point where /get-release-approval presents the PR: currentMember is "user_verification".
const memberOf = (s) => evalJson(s, `process.stdout.write(JSON.stringify(require(${JSON.stringify(X.lib("hooks/lib/presentation-members.js"))}).currentMember(process.argv[2])));`);
// Every step through push_branch settles as the real flow settles it: a plan step approved, a glossary
// step with its glossary_check record bound to the scene's glossary repo (seedStarted made <scene>/glossary-repo).
const SETTLE_RELEASE = `const sid = process.argv[2], wf = require(${JSON.stringify(X.lib("hooks/workflow-state/state-io.js"))});
const G = require(${JSON.stringify(X.lib("tests/lib/glossary-check-record.js"))});
for (const st of ["research", "outline", "detail", "branching_complete", "write_tests", "review_tests", "write_code",
  "run_tests", "review_security", "docs", "review_docs", "push_branch"]) {
  if (st === "outline" || st === "detail") require(${JSON.stringify(X.lib("tests/lib/plan-approval-fixture.js"))}).approveLive(sid, st);
  if (G.GLOSSARY_STEPS.includes(st)) G.completeWithRecord(sid, st, process.argv[3], wf.markStep);
  else wf.markStep(sid, st, "complete");
}`;
const repoOf = (dir) => path.join(dir, "glossary-repo").replace(/\\/g, "/");
function atRelease(s) {
  X.nodeEval(s.dir, SETTLE_RELEASE, [s.sid, repoOf(s.dir)]);
  assert.strictEqual(memberOf(s), "user_verification", "fixture: the release scene awaits user_verification");
  return s;
}
// seedRecord(s, o): a prompt turn written as UserPromptSubmit writes it, then a presentation record
// of o.member (default outline, the current member) in the planned schema. o.spent / o.awaits:false / o.oldTurn make it settled.
function seedRecord(s, o) {
  X.nodeEval(s.dir, `
const fs = require("fs"), path = require("path");
const sid = process.argv[2], o = JSON.parse(process.argv[3]);
const turn = require(${JSON.stringify(X.lib("hooks/lib/prompt-turn-id.js"))}).writePromptTurn(sid, null, null);
if (!turn) throw new Error("no prompt turn written");
const dir = require(${JSON.stringify(X.lib("hooks/workflow-state"))}).getSessionStateDir(sid);
fs.mkdirSync(dir, { recursive: true });
const now = new Date().toISOString(), member = o.member || "outline";
const rec = { recordId: "rec-" + sid, member, link: { url: "https://example.invalid/o/r/blob/main/" + sid + "-" + member + ".md" },
  turnId: o.oldTurn ? "0".repeat(32) : turn, recordedAt: now, writer: "plan-link", awaitsSentinel: o.awaits !== false,
  versions: [{ identity: member === "user_verification" ? { headSha: "d".repeat(40) } : { contentSha: "a".repeat(64) }, recordedAt: now, writer: "plan-link" }] };
if (o.spent) rec.spentAt = now;
fs.writeFileSync(path.join(dir, sid + ".presentation-record-" + member + ".json"), JSON.stringify(rec));`, [s.sid, JSON.stringify(o || {})]);
  return s;
}
// seedReceipt(s, o): a well-formed receipt of the outline step awaiting its sentinel (o.awaits false: not
// awaiting; o.continued adds continuedAt).
function seedReceipt(s, o) {
  X.nodeEval(s.dir, `
const fs = require("fs"), path = require("path");
const sid = process.argv[2], o = JSON.parse(process.argv[3]);
const dir = require(${JSON.stringify(X.lib("hooks/workflow-state"))}).getSessionStateDir(sid);
fs.mkdirSync(dir, { recursive: true });
const now = new Date().toISOString();
const r = { absPath: path.join(dir, sid + "-outline.md").replace(/\\\\/g, "/"), link: { kind: "url", value: "https://example.invalid/o/r/blob/main/x.md" },
  anchorUuid: "a-anchor", writtenAt: now, recordId: "rec-r-" + sid, identity: { contentSha: "b".repeat(64) }, awaitsSentinel: o.awaits !== false };
if (o.continued) r.continuedAt = now;
fs.writeFileSync(path.join(dir, sid + ".confirm-plan-receipt-outline.json"), JSON.stringify(r));`, [s.sid, JSON.stringify(o || {})]);
  return s;
}
// evalJson(s, code) -> the JSON a child in the scene's env prints (pins of the scene).
const evalJson = (s, code) => JSON.parse(X.nodeEval(s.dir, code, [s.sid]));

const assertQuiet = (r) => {
  assert.strictEqual(r.status, 0, `rc 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(!r.json || r.json.decision !== "block", `no block (got ${r.stdout})`);
};
const assertBlocks = (r, re) => {
  assert.strictEqual(r.status, 2, `rc 2 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.ok(r.json && r.json.decision === "block" && (!re || re.test(r.json.reason)), `block (got ${r.stdout})`);
};
const SETTLED = { "spent": { spent: true }, "not awaiting a sentinel": { awaits: false }, "of an older turn": { oldTurn: true },
  "of a member not awaited now (intent)": { member: "intent" } };

caseBegin("priority-constant", "hooks/lib/stop-block-priority.js");
test("STOP_BLOCK_PRIORITY orders confirm guard > supervisor > premature-stop > Jev", () => {
  const { STOP_BLOCK_PRIORITY } = require(X.lib("hooks/lib/stop-block-priority.js"));
  assert.ok(Array.isArray(STOP_BLOCK_PRIORITY) && Object.isFrozen(STOP_BLOCK_PRIORITY), "a frozen array");
  const at = (re) => STOP_BLOCK_PRIORITY.findIndex((x) => re.test(String(x)));
  const idx = [/confirm/i, /supervisor/i, /premature/i, /jev/i].map(at);
  assert.ok(idx.every((i) => i >= 0), `every issuer named: ${JSON.stringify(STOP_BLOCK_PRIORITY)}`);
  assert.deepStrictEqual(idx.slice().sort((a, b) => a - b), idx, `order: ${JSON.stringify(STOP_BLOCK_PRIORITY)}`);
});
caseEnd();

caseBegin("pending-presentation-predicate", "hooks/lib/stop-block-priority.js");
const PRED = `const sid = process.argv[2];
const p = require(${JSON.stringify(X.lib("hooks/lib/stop-block-priority.js"))});
const r = require(${JSON.stringify(X.lib("hooks/lib/presentation-record.js"))});
process.stdout.write(JSON.stringify({ yields: p.yieldsToPresentation(sid), pending: r.hasPendingPresentation(sid) }));`;
test("an unspent awaitsSentinel record of the current turn -> pending, the others yield", () => {
  const s = seedRecord(started("pr"));
  assert.deepStrictEqual(evalJson(s, PRED), { yields: true, pending: true });
});
test("a receipt of the current member awaiting its sentinel, neither continued nor consumed -> pending", () => {
  const s = seedReceipt(started("rc"));
  assert.deepStrictEqual(evalJson(s, PRED), { yields: true, pending: true });
});
test("control: nothing seeded, a continued receipt, or a settled record -> not pending", () => {
  assert.deepStrictEqual(evalJson(started("none"), PRED), { yields: false, pending: false });
  assert.deepStrictEqual(evalJson(seedReceipt(started("rcc"), { continued: true }), PRED), { yields: false, pending: false });
  assert.deepStrictEqual(evalJson(seedReceipt(started("rcn"), { awaits: false }), PRED), { yields: false, pending: false }, "not awaiting");
  for (const [label, o] of Object.entries(SETTLED)) {
    assert.deepStrictEqual(evalJson(seedRecord(started(`st${label.length}`), o), PRED), { yields: false, pending: false }, label);
  }
});
caseEnd();

caseBegin("matrix-row-pending-presentation", "hooks/lib/stop-exemption-policy.js");
test("EXEMPTION_MATRIX row pending-presentation = {c4:true, c2:true, nextStep:false, promptNotify:false}", () => {
  const { EXEMPTION_MATRIX } = require(X.lib("hooks/lib/stop-exemption-policy.js"));
  assert.deepStrictEqual(EXEMPTION_MATRIX["pending-presentation"], { c4: true, c2: true, nextStep: false, promptNotify: false });
});
test("the real buildExemptionDeps: the session row answers pending-presentation, null without a presentation", () => {
  const code = `const g = require(${JSON.stringify(X.lib(C4))});
process.stdout.write(JSON.stringify(g.firstExemption("session", { sid: process.argv[2] }, g.buildExemptionDeps(), [])));`;
  assert.strictEqual(evalJson(seedRecord(started("fx")), code), "pending-presentation");
  assert.strictEqual(evalJson(started("fxc"), code), null, "control");
});
caseEnd();

caseBegin("c4-yields-to-presentation", "hooks/stop-premature-stop-guard.js");
test("control: no presentation, non-dialog turn -> [C4 premature-stop] block", () => {
  const { dir, sid } = started("c4ctl");
  assertBlocks(X.runHook(C4, dir, X.stopInput(dir, sid, X.NON_DIALOG())), /\[C4 premature-stop\]/);
});
test("a pending presentation, same non-dialog turn -> exit 0, no output, no finding", () => {
  const s = seedRecord(started("c4p"));
  const r = X.runHook(C4, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG()));
  assertQuiet(r);
  assert.strictEqual(r.stdout.trim(), "", "no decision payload");
  const st = X.readSup(s.dir, s.sid);
  assert.deepStrictEqual((st && st.layer1 && st.layer1.findings) || [], [], "no premature-stop finding");
});
for (const [label, o] of Object.entries(SETTLED)) {
  test(`a record ${label} is no pending presentation -> C4 blocks as before`, () => {
    const s = seedRecord(started(`c4s${label.length}`), o);
    assertBlocks(X.runHook(C4, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG())), /\[C4 premature-stop\]/);
  });
}
caseEnd();

caseBegin("c2-yields-to-presentation", "hooks/supervisor-guard.js");
test("control: alert armed, no presentation -> C2 blocks", () => {
  const { dir, sid } = armed("c2ctl");
  assertBlocks(X.runHook(C2, dir, X.stopInput(dir, sid, X.NON_DIALOG())));
});
test("alert armed + a pending presentation -> C2 silent and the alert state is left unchanged", () => {
  const s = seedRecord(armed("c2p"));
  const before = X.readSup(s.dir, s.sid);
  const r = X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG()));
  assertQuiet(r);
  assert.deepStrictEqual(X.readSup(s.dir, s.sid).alert, before.alert, "the alert was consumed or changed");
});
test("the deferred block fires on the next Stop once the presentation is spent", () => {
  const s = seedRecord(armed("c2d"));
  assertQuiet(X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG(), "a")));
  seedRecord(s, { spent: true });
  assertBlocks(X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG(), "b")));
});
caseEnd();

// The other three supervisor-guard blocks (S8): cumSev=error (2), a sentinel hang (3) and the audit
// Phase A arm. Each scene blocks on its own; a pending presentation silences it and leaves the
// whole supervisor state (retry count, audit run) as it was; once spent, the next Stop blocks.
const S = require("./feature-2698-supervisor/audit-scene");
const HANG = () => [X.U("Run the research step."), X.A(X.T("Marking the step."), X.TU("Bash", { command: 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"' }))];
const C2_BRANCHES = {
  cumSev: { seed(tag) {
    const s = started(tag);
    X.seedSup(s.dir, s.sid, { alert: { alert_phase: "pending", cumulative_severity: "error", findings: [S.finding("error", "fixture error")] } });
    return s;
  }, entries: X.NON_DIALOG, re: /cumulative_severity=error/ },
  hang: { seed: (tag) => started(tag), entries: HANG, re: /sentinel hang detected/ },
  phaseA: { seed(tag) {
    const s = started(tag);
    X.markSteps(s.dir, s.sid, [["write_code", "complete"]]);
    X.seedSup(s.dir, s.sid, {});
    return s;
  }, entries: X.NON_DIALOG, re: /supervisor-audit/ },
};
let bn = 0;
function branchControl(key) {
  const b = C2_BRANCHES[key];
  const s = b.seed(`c2${key}${++bn}`);
  assertBlocks(X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, b.entries())), b.re);
}
function branchYields(key) {
  const b = C2_BRANCHES[key];
  const s = seedRecord(b.seed(`c2${key}${++bn}`));
  const before = X.readSup(s.dir, s.sid);
  assertQuiet(X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, b.entries(), "a")));
  assert.deepStrictEqual(X.readSup(s.dir, s.sid), before, `${key}: the supervisor state was changed`);
  seedRecord(s, { spent: true });
  assertBlocks(X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, b.entries(), "b")), b.re);
}

caseBegin("c2-cumsev-error-yields-to-presentation", "hooks/supervisor-guard.js");
test("control: cumulative severity error, no presentation -> C2 blocks", () => branchControl("cumSev"));
test("cumulative severity error + a pending presentation -> silent, state unchanged; spent -> blocks next Stop", () => branchYields("cumSev"));
caseEnd();

caseBegin("c2-hang-yields-to-presentation", "hooks/supervisor-guard.js");
test("control: a sentinel hang, no presentation -> C2 blocks", () => branchControl("hang"));
test("a sentinel hang + a pending presentation -> silent, state unchanged; spent -> blocks next Stop", () => branchYields("hang"));
caseEnd();

caseBegin("c2-audit-phase-a-yields-to-presentation", "hooks/supervisor-guard.js");
test("control: an unconsumed audit edge (Phase A), no presentation -> C2 arms and blocks", () => branchControl("phaseA"));
test("Phase A + a pending presentation -> silent, no run armed; spent -> arms and blocks next Stop", () => branchYields("phaseA"));
caseEnd();

// Jev runs under C4's route: with a pending presentation the session exemption leaves keysForRoute
// empty, so the mock is never asked. The fake next-step answers ACTION=invoke so only the new row
// can quiet C4.
const F = require("./feature-2461-jev/fixture");
const JROOT = X.tmpRoot("2935jev");
const mock = F.startMock(path.join(JROOT, "mock"));
after(() => { mock.stop(); X.rmRoot(JROOT); });
const WORK = [X.U("go"), X.A(X.TU("Bash", { command: "ls" })), X.R(), X.A(X.T("Next I will edit report.js."))];
// jevStop(name, pending, member): member (default outline, the started session's current member) names
// the pending record; user_verification settles the release steps first and carries a head-SHA identity and a PR link.
function jevStop(name, pending, member) {
  const sc = F.scene(JROOT, name);
  const sid = F.newSid();
  F.seedStarted(sc, sid);
  if (member === "user_verification") {
    const r = F.nodeEval(sc, null, SETTLE_RELEASE, [sid, repoOf(sc.dir)]);
    assert.strictEqual(r.status, 0, `fixture: settling the release steps failed: ${r.stderr}`);
  }
  if (pending) {
    const r = F.nodeEval(sc, null, `const fs = require("fs"), path = require("path"); const sid = process.argv[2], member = process.argv[3];
const uv = member === "user_verification";
const turn = require(${JSON.stringify(F.lib("hooks/lib/prompt-turn-id.js"))}).writePromptTurn(sid, null, null);
const dir = require(${JSON.stringify(F.lib("hooks/workflow-state"))}).getSessionStateDir(sid);
fs.mkdirSync(dir, { recursive: true }); const now = new Date().toISOString();
fs.writeFileSync(path.join(dir, sid + ".presentation-record-" + member + ".json"), JSON.stringify({ recordId: "rec-j", member,
  link: { url: uv ? "https://example.invalid/o/r/pull/7" : "https://example.invalid/o/r/blob/main/i.md" }, turnId: turn, recordedAt: now,
  writer: "plan-link", awaitsSentinel: true,
  versions: [{ identity: uv ? { headSha: "e".repeat(40) } : { contentSha: "c".repeat(64) }, recordedAt: now, writer: "plan-link" }] }));`, [sid, member || "outline"], { JEV: "off" });
    assert.strictEqual(r.status, 0, `fixture: seeding the record failed: ${r.stderr}`);
  }
  const tp = F.writeTranscript(sc, "t", WORK);
  const fake = F.fakeNextStepEnv("stdout:ACTION=invoke\\nNEXT_SKILL=research\\n");
  mock.conv(0.02, { "work-remaining": 0.97 });
  const before = mock.count("systemone");
  const o = F.runHook(sc, mock, C4, { session_id: sid, hook_event_name: "Stop", stop_hook_active: false, transcript_path: tp, cwd: F.fwd(sc.cwd) }, fake);
  return { o, q: mock.count("systemone") - before };
}

caseBegin("jev-yields-to-presentation", "hooks/stop-premature-stop-guard.js");
test("control: no presentation, fake next-step ACTION=invoke -> C4 blocks", () => {
  const r = jevStop("ctl", false);
  assert.strictEqual(r.o.status, 2, `rc 2 (stdout: ${r.o.stdout.slice(0, 200)} stderr: ${r.o.stderr.slice(0, 200)})`);
});
test("a pending presentation -> exit 0, no output, Jev not asked", () => {
  const r = jevStop("pend", true);
  assert.strictEqual(r.o.status, 0, `rc 0 (stdout: ${r.o.stdout.slice(0, 200)} stderr: ${r.o.stderr.slice(0, 200)})`);
  assert.strictEqual(r.o.stdout, "", "no decision payload");
  assert.strictEqual(r.q, 0, "Jev was asked");
});
caseEnd();

// The release presentation (member user_verification, a PR link with a head-SHA identity) is a
// presentation like the plan ones: while unspent, no other Stop blocker fires.
caseBegin("user-verification-record-quiets-every-blocker", "hooks/lib/stop-block-priority.js");
const UV = { member: "user_verification" };
test("an unspent user_verification record of the current turn is a pending presentation", () => {
  assert.deepStrictEqual(evalJson(seedRecord(atRelease(started("uvp")), UV), PRED), { yields: true, pending: true });
  assert.deepStrictEqual(evalJson(seedRecord(atRelease(started("uvs")), { member: "user_verification", spent: true }), PRED), { yields: false, pending: false }, "spent");
  assert.deepStrictEqual(evalJson(seedRecord(started("uvo"), UV), PRED), { yields: false, pending: false }, "the outline is awaited");
});
test("user_verification pending -> C4 (premature-stop) exits 0 with no payload", () => {
  const s = seedRecord(atRelease(started("uvc4")), UV);
  const r = X.runHook(C4, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG()));
  assertQuiet(r);
  assert.strictEqual(r.stdout.trim(), "", "no decision payload");
});
test("user_verification pending + alert armed -> C2 (supervisor) silent, alert unchanged", () => {
  const s = seedRecord(atRelease(armed("uvc2")), UV);
  const before = X.readSup(s.dir, s.sid);
  assertQuiet(X.runHook(C2, s.dir, X.stopInput(s.dir, s.sid, X.NON_DIALOG())));
  assert.deepStrictEqual(X.readSup(s.dir, s.sid).alert, before.alert, "the alert was consumed or changed");
});
test("user_verification pending -> Jev not asked, C4 exit 0", () => {
  const r = jevStop("uvpend", true, "user_verification");
  assert.strictEqual(r.o.status, 0, `rc 0 (stdout: ${r.o.stdout.slice(0, 200)} stderr: ${r.o.stderr.slice(0, 200)})`);
  assert.strictEqual(r.o.stdout, "", "no decision payload");
  assert.strictEqual(r.q, 0, "Jev was asked");
});
caseEnd();

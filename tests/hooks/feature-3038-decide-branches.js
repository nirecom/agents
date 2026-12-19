#!/usr/bin/env node
"use strict";
// Tests: hooks/gate-reset-from-sentinel/decide.js, hooks/gate-reset-from-sentinel/judge.js, hooks/workflow-state/reentry/reason-block.js
// Tags: TL2, reset-from, reentry-limit, step-reentry, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
// #3038 path 2 (detail S2-1..S2-4): decideReset judges the reentry limit before the structural checks, so a
// structural ask (current step, target, CONFIRM_* flag, a late error) on a reset that also hits the limit
// becomes a "limit" decision carrying the structural why; the gate records its reentry_ask and an approval
// reaches the reset. Unreadable state and an unknown step still ask without judging the limit.
// TL3 gap: the real permission dialog is not driven; the gate's ask output and the recorded reentry_ask stand in.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const T = require("./feature-3038-trusted-skip/fixture");
const G = require("./feature-3170-b-reset-gate/fixture");
const { withConfirmEnv } = require("../lib/confirm-env-fixture");
const { X, F, E } = T;
after(() => { E.cleanup(); G.E.cleanup(); restore(); });

const decide = (args) => F.need("hooks/gate-reset-from-sentinel/decide.js", "decideReset")(args);
// run(sid, target, cfg, extra) — decideReset on the stored state of sid under cfg.
const run = (sid, target, cfg, extra) => withConfirmEnv(cfg || E.CFG_OFF, () =>
  decide(Object.assign({ state: F.read(sid), sid, target, repoDir: E.REPO }, extra || {})));
let n = 0;
// atLimit(tag, current) — a session at current whose outline already has two reentries (the next one is the third).
const atLimit = (tag, current) => X.session(`d-${tag}-${++n}`, current || "detail", ["outline", "outline"]);
const below = (tag, current) => X.session(`d-${tag}-${++n}`, current || "detail", []);
const id = (tag) => `toolu_d_${tag}_${++n}`;
const show = (r) => JSON.stringify(r);

// expectLimit(r, structural, label) — a limit decision on outline carrying the structural why (or none).
function expectLimit(r, structural, label) {
  assert.strictEqual(r.decision, "limit", `${label}: ${show(r)}`);
  assert.deepStrictEqual(r.limit, ["outline"], `${label}: limit`);
  assert.match(r.why, /reentry-limit: outline/, `${label}: why`);
  if (structural === null) {
    assert.ok(r.structural == null, `${label}: no structural why: ${show(r)}`);
    return;
  }
  assert.match(String(r.structural), structural, `${label}: structural`);
  assert.match(r.why, new RegExp(`^${structural.source}.*; reentry-limit: outline`), `${label}: the structural why leads`);
}

caseBegin("unreadable-state-asks", "hooks/gate-reset-from-sentinel/decide.js");
test("(c) state null / without steps / broken seq: ask, the limit is not judged, the why names the recovery", () => {
  const sid = atLimit("unread");
  const st = F.read(sid);
  const noSteps = Object.assign({}, st);
  delete noSteps.steps;
  const gap = Object.assign({}, st, { events: st.events.map((e, i) => (i === 3 ? Object.assign({}, e, { seq: e.seq + 100 }) : e)) });
  const ROWS = [["state null", null, /state-unreadable/], ["no steps", noSteps, /state-unreadable/], ["seq gap", gap, /./]];
  for (const [label, state, why] of ROWS) {
    const r = withConfirmEnv(E.CFG_OFF, () => decide({ state, sid, target: "outline", repoDir: E.REPO }));
    assert.strictEqual(r.decision, "ask", `${label}: ${show(r)}`);
    assert.match(r.why, why, `${label}: why`);
    assert.ok(r.limit === undefined && r.structural == null, `${label}: the limit is not judged: ${show(r)}`);
    assert.match(r.why, /RESET_FROM/, `${label}: the why names the recovery (fix the state file or re-run RESET_FROM): ${r.why}`);
  }
});
caseEnd();

caseBegin("unknown-step-asks", "hooks/gate-reset-from-sentinel/decide.js");
test("(b) unknown step with the limit reached elsewhere: ask, the why lists the valid step names", () => {
  const r = run(atLimit("unknown"), "bogus_step");
  assert.strictEqual(r.decision, "ask", show(r));
  assert.match(r.why, /unknown-step/, r.why);
  for (const s of F.STEPS) assert.ok(r.why.includes(s), `the why names ${s}: ${r.why}`);
});
caseEnd();

caseBegin("structural-with-limit", "hooks/gate-reset-from-sentinel/decide.js");
test("(a) + limit: target-at-or-after, confirm-flag-not-off, no-current-step each become a limit decision", () => {
  const late = lateSession("late");
  const rl = run(late, "review_security");
  assert.strictEqual(rl.decision, "limit", `target-at-or-after: ${show(rl)}`);
  assert.deepStrictEqual(rl.limit, ["review_security"], "target-at-or-after: limit");
  assert.match(String(rl.structural), /target-at-or-after-current-step/, show(rl));
  assert.match(rl.why, /^target-at-or-after-current-step.*; reentry-limit: review_security/, rl.why);

  expectLimit(run(atLimit("confirm"), "outline", T.CFG_ON), /confirm-flag-not-off/, "confirm-flag-not-off");

  expectLimit(run(noCurrent("nocur"), "outline"), /no-current-step/, "no-current-step");
});
caseEnd();

// lateSession(tag) — review_security at the limit, write_code pending again, current step docs.
function lateSession(tag) {
  const sid = X.session(`d-${tag}-${++n}`, "docs", ["review_security", "review_security"]);
  F.append(sid, [F.st("write_code", "pending")]);
  return sid;
}
// noCurrent(tag) — outline at the limit and no current step. history() writes reentries only in
// [outline, detail), so outline alone sits at the limit; completing detail onward leaves no current step.
function noCurrent(tag) {
  const sid = atLimit(tag, "detail");
  F.append(sid, F.STEPS.slice(F.idx("detail")).map((s) => F.st(s, "complete")));
  return sid;
}

caseBegin("gate-records-ask-per-structural-row", "hooks/gate-reset-from-sentinel/judge.js");
test("gate: each (a) + limit row asks with both whys, records its reentry_ask, and the approved call applies", () => {
  // The late errors (decide-failed after the limit, current-step-unreadable) are injected in-process
  // only; the gate runs in a child process, so they are covered by decideReset above, not here.
  const ROWS = [
    ["target-at-or-after-current-step", () => lateSession("g-late"), "review_security", E.CFG_OFF],
    ["confirm-flag-not-off", () => atLimit("g-confirm"), "outline", T.CFG_ON],
    ["no-current-step", () => noCurrent("g-nocur"), "outline", E.CFG_OFF],
  ];
  for (const [why, make, target, cfg] of ROWS) {
    const sid = make();
    const t = id(why);
    const g = X.runGate(E, sid, X.bash(X.resetCmd(target), t), { cfg });
    assert.strictEqual(g.decision, "ask", `${why}: ${show(g)}`);
    assert.match(g.reason, new RegExp(`^why: ${why}[^;\\n]*; reentry-limit: ${target}`, "m"), `${why}: ${g.reason}`);
    const asks = X.asks(sid);
    assert.strictEqual(asks.length, 1, `${why}: one reentry_ask: ${show(asks)}`);
    assert.deepStrictEqual([asks[0].target, asks[0].tool_use_id, asks[0].steps], [target, t, [target]], `${why}: the ask row`);
    T.expectApplied(sid, target, { id: t, cfg }, `${why}: the approved call`);
  }
});
caseEnd();

caseBegin("gate-ask-write-fails-denies", "hooks/gate-reset-from-sentinel/judge.js");
test("gate: a reentry_ask that cannot be written (state lock held) denies and records nothing", () => {
  const sid = atLimit("g-lockfail");
  const lock = `${F.statePath(sid)}.lock`;
  const before = X.events(sid);
  // A lock held by a live pid on this host is never taken over, so the gate's appendEvents times out.
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }));
  let g;
  try {
    g = X.runGate(E, sid, X.bash(X.resetCmd("outline"), id("lockfail")), { cfg: T.CFG_ON });
  } finally {
    fs.rmSync(lock, { force: true });
  }
  assert.strictEqual(g.decision, "deny", `the write failed, so no approval could reach the reset: ${show(g)}`);
  assert.match(g.reason, /reentry_ask could not be recorded/, g.reason);
  assert.deepStrictEqual(X.events(sid), before, "nothing recorded");
  assert.strictEqual(X.asks(sid).length, 0, "no reentry_ask");
});
caseEnd();

caseBegin("structural-without-limit", "hooks/gate-reset-from-sentinel/decide.js");
test("(a) without the limit: the structural ask stays as today", () => {
  const r = run(below("confonly"), "outline", T.CFG_ON);
  assert.strictEqual(r.decision, "ask", show(r));
  assert.match(r.why, /^confirm-flag-not-off$/, r.why);
  const a = run(below("allow"), "outline");
  assert.strictEqual(a.decision, "allow", show(a));
});
caseEnd();

caseBegin("limit-only", "hooks/gate-reset-from-sentinel/decide.js");
test("limit without a structural ask: limit decision, structural null", () => {
  expectLimit(run(atLimit("plain"), "outline"), null, "limit only");
});
caseEnd();

caseBegin("late-errors", "hooks/gate-reset-from-sentinel/decide.js");
test("an error in limitSteps asks decide-failed; an error after it keeps the limit with structural decide-failed", () => {
  const sid = below("limfail");
  T.breakRecord(sid, "detail-plan");
  try {
    const r = run(sid, "outline");
    assert.strictEqual(r.decision, "ask", `limitSteps reads the record of the pending detail and fails: ${show(r)}`);
    assert.match(r.why, /decide-failed/, r.why);
  } finally {
    T.fixRecord(sid, "detail-plan");
  }
  const boom = (at) => { if (at === "current-step") throw new Error("fixture checkpoint"); };
  expectLimit(run(atLimit("cpfail"), "outline", null, { checkpoint: boom }), /error: decide-failed/, "checkpoint throws after the limit");
  const plain = run(below("cpfail2"), "outline", null, { checkpoint: boom });
  assert.strictEqual(plain.decision, "ask", show(plain));
  assert.match(plain.why, /^error: decide-failed$/, plain.why);
});
caseEnd();

caseBegin("current-step-unreadable-with-limit", "hooks/gate-reset-from-sentinel/decide.js");
test("current-step-unreadable + limit: limit decision with the structural why", () => {
  const eff = F.mod("hooks/workflow-state/effective-state");
  const saved = eff.reconcileEffectiveState;
  eff.reconcileEffectiveState = () => { throw new Error("fixture snapshot failure"); };
  try {
    expectLimit(run(atLimit("curfail"), "outline"), /current-step-unreadable/, "current-step-unreadable");
  } finally {
    eff.reconcileEffectiveState = saved;
  }
});
caseEnd();

caseBegin("ask-block-shows-both", "hooks/workflow-state/reentry/reason-block.js");
test("askReason with a structural why shows the structural reason, the limit and that approval covers both", () => {
  const words = F.mod("hooks/workflow-state/reentry/reason-block.js");
  const result = {
    decision: "limit", why: "confirm-flag-not-off; reentry-limit: outline", structural: "confirm-flag-not-off",
    limit: ["outline"], target: "outline", rows: [{ seq: 9, at: "2026-01-01T00:00:00.000Z", from_step: "outline", reason: "r1" }],
  };
  const text = words.askReason("outline", "redo the outline", result);
  assert.match(text, /^RESET_FROM_outline needs your approval: redo the outline/, text);
  assert.match(text, /^why: confirm-flag-not-off/m, "the structural regex still matches the why line");
  assert.match(text, /reset count: 1 before this one/, text);
  const tail = text.split("\n").slice(1).join("\n");
  assert.ok((tail.match(/confirm-flag-not-off/g) || []).length >= 2, `the structural reason is shown on its own, beside the why: ${text}`);
  assert.match(tail.replace(/^why:.*$/m, ""), /outline/, `the limit step is shown on its own: ${text}`);
  assert.match(text, /both/i, `approving approves both: ${text}`);
});
caseEnd();

// #3267 case 1: at the limit the step's reentry is N+1 (the resets appended step_reentry) while its last
// review row carries reentry N; the ask block's fact line reads that row (the window's last), not "unknown".
caseBegin("ask-block-last-review-of-previous-reentry", "hooks/workflow-state/reentry/reason-block.js");
test("askReason's limit fact line reports the window's last review even when its reentry is behind the step's", () => {
  const words = F.mod("hooks/workflow-state/reentry/reason-block.js");
  const STORE = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
  const path = require("node:path");
  const sid = `d-lastrev-${process.pid}-${++n}`;
  const at = (m) => new Date(Date.UTC(2026, 0, 1) + m * 60000).toISOString();
  const re = (seq) => ({ kind: "step_reentry", step: "outline", cause: "reset", trigger_id: `reset:${seq}`,
    provenance: "declared", origin: "fixture-3267", seq, at: at(seq * 10) });
  // Two resets of outline (reentry 2 now); the last review ran in reentry 1, between them, and ended exit 2.
  const view = { created_at: at(0), events: [re(1), re(2)], steps: { outline: { status: "pending" } } };
  const file = STORE.files(sid, "outline-plan", { forWrite: true }).record;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ schema_version: 2, format: "outline-plan", reentry: 1, reentry_cause: "reset", round: 1,
    fingerprint: "a".repeat(40), verdict: "NEEDS_REVISION", exit: 2, source: "codex", at: at(15) })}\n`);
  const result = { decision: "limit", why: "reentry-limit: outline", limit: ["outline"], target: "outline", rows: [],
    facts: { sid, view, repoDir: null } };
  const text = words.askReason("outline", "redo the outline", result);
  assert.match(text, /^- outline: concerns left at the last review: yes;/m, text);
});
caseEnd();

caseBegin("gate-records-ask-and-applies", "hooks/gate-reset-from-sentinel/judge.js");
test("gate: confirm-flag-not-off + limit asks, records the reentry_ask, and the approved call applies", () => {
  const sid = atLimit("gate");
  const t = id("gate");
  const g = X.runGate(E, sid, X.bash(X.resetCmd("outline"), t), { cfg: T.CFG_ON });
  assert.strictEqual(g.decision, "ask", show(g));
  assert.match(g.reason, /confirm-flag-not-off/, g.reason);
  assert.match(g.reason, /reentry-limit/, g.reason);
  const asks = X.asks(sid);
  assert.strictEqual(asks.length, 1, `one reentry_ask: ${show(asks)}`);
  assert.strictEqual(asks[0].tool_use_id, t);
  assert.deepStrictEqual(asks[0].steps, ["outline"]);
  T.expectApplied(sid, "outline", { id: t }, "the approved call");
  const noId = atLimit("gate-noid");
  const d = X.runGate(E, noId, X.bash(X.resetCmd("outline")), { cfg: T.CFG_ON });
  assert.strictEqual(d.decision, "deny", `no tool_use_id: deny as today: ${show(d)}`);
});
caseEnd();

caseBegin("gate-unreadable-records-nothing", "hooks/gate-reset-from-sentinel/judge.js");
test("gate: an unknown step at the limit asks and records no reentry_ask", () => {
  const sid = atLimit("gate-unknown");
  const g = X.runGate(E, sid, X.bash(X.resetCmd("bogus_step"), id("gu")), { cfg: T.CFG_ON });
  assert.strictEqual(g.decision, "ask", show(g));
  assert.match(g.reason, /unknown-step/, g.reason);
  assert.strictEqual(X.asks(sid).length, 0, "no reentry_ask");
});
caseEnd();

caseBegin("b-record-expired-rerun", "hooks/gate-reset-from-sentinel/judge.js");
test("B row: B record expires -> bRefused -> re-run -> confirm-flag-not-off + limit -> approved -> applied", () => {
  const sid = G.session("d3038", "detail-plan", ["outline", "outline"]);
  const runB = G.runOf("detail-plan");
  G.withRun(sid, runB);
  G.bRecord(sid, runB, "C1", "outline");
  const t1 = id("b1");
  const g1 = G.gate(sid, "outline", t1);
  assert.strictEqual(g1.decision, "ask", `the B record skips the structural ask, the limit asks: ${show(g1)}`);
  assert.doesNotMatch(g1.reason, G.STRUCTURAL, g1.reason);
  G.row(sid, "detail-plan", 0, 3);
  const before = X.events(sid).length;
  const h1 = G.handler(sid, "outline", t1);
  assert.ok(h1.unapplied.some((m) => /NOT applied/.test(m) && /re-run the reset/.test(m)), `bRefused: ${show(h1)}`);
  assert.strictEqual(X.events(sid).length, before, "bRefused writes nothing");
  const t2 = id("b2");
  const g2 = G.gate(sid, "outline", t2);
  assert.strictEqual(g2.decision, "ask", show(g2));
  assert.match(g2.reason, G.STRUCTURAL, g2.reason);
  assert.match(g2.reason, /reentry-limit/, g2.reason);
  const asks = X.asks(sid).filter((a) => a.tool_use_id === t2);
  assert.strictEqual(asks.length, 1, `the re-run records its reentry_ask: ${show(X.asks(sid))}`);
  G.expectApplied(sid, "outline", t2, undefined, "the approved re-run applies without a B record");
});
caseEnd();

caseBegin("handler-unknown-step-wording", "hooks/gate-reset-from-sentinel/decide.js");
test("the handler's unknown-step refusal and the gate's why give the same guidance (valid names, re-run)", () => {
  const sid = below("hu");
  const bytes = fs.readFileSync(F.statePath(sid), "utf8");
  const before = X.events(sid);
  const r = T.handler(sid, "bogus_step", { cfg: E.CFG_OFF });
  assert.deepStrictEqual(X.events(sid), before, "the unknown step is refused before any event is written");
  assert.strictEqual(fs.readFileSync(F.statePath(sid), "utf8"), bytes, "the state file is byte-identical");
  const text = r.unapplied.join("\n");
  for (const s of F.STEPS) assert.ok(text.includes(s), `handler names ${s}: ${text}`);
  const why = run(sid, "bogus_step").why;
  assert.match(text, /re-?run/i, `handler: re-run with the right name: ${text}`);
  assert.match(why, /re-?run/i, `gate: re-run with the right name: ${why}`);
});
caseEnd();

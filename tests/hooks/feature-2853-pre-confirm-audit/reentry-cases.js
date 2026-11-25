"use strict";
// #3143 S9 cases for feature-2853-pre-confirm-audit.js: `next-step --gate` records a BLOCK audit
// verdict as one step_reentry (cause audit-block, trigger_id audit:<runId>), dedups a re-read run,
// reaches REASON=reentry-limit on the third BLOCK, closes fail-closed when the write fails, and
// writes nothing for audit-wait / CONTINUE / WARN, nor for an audit-block without a BLOCK verdict
// (judgment error, cap-reached on a non-terminal run). Each export takes the driver's check().
const path = require("path");
const D = require("./driver");
const { X, S, ROOT, gate } = D;

const FAULT = path.join(__dirname, "reentry-throw-preload.js");
const faultEnv = () => ({ CC_REENTRY_WRITE_THROW: "1", NODE_OPTIONS: X.nodeOptions([FAULT]) });

// reentries(sid, step) -> the step_reentry events of the session's workflow state stream.
function reentries(sid, step) {
  let raw = null;
  try { raw = require(path.join(ROOT, "hooks/workflow-state/state-io/core")).readRawState(sid); } catch (_) { raw = null; }
  const ev = (raw && Array.isArray(raw.events)) ? raw.events : [];
  return ev.filter((e) => e && e.kind === "step_reentry" && (step === undefined || e.step === step));
}

// w1: a BLOCK verdict with a runId writes exactly one step_reentry; a rerun keeps it at one.
function w1(check) {
  const s = X.sessionAt("outline", { audit: false });
  const runB = S.settle(s.sid, "outline", "BLOCK");
  const g = gate(s.sid);
  check("(w1) fixture: BLOCK gate is audit-block on the BLOCK run",
    g.action === "audit-block" && g.lines.GATE_AUDIT_RUN_ID === runB, g.out || g.err);
  const rec = reentries(s.sid, "outline");
  check("(w1) one step_reentry for outline", rec.length === 1, D.show(rec));
  const e = rec[0] || {};
  check("(w1) cause audit-block", e.cause === "audit-block", D.show(e));
  check("(w1) trigger_id audit:<runId>", e.trigger_id === `audit:${runB}`, D.show([e, runB]));
  const g2 = gate(s.sid);
  check("(w1) rerun: still audit-block", g2.action === "audit-block", g2.out || g2.err);
  check("(w1) rerun on the same run: still one step_reentry", reentries(s.sid, "outline").length === 1, D.show(reentries(s.sid, "outline")));
}

// w2: three BLOCKs on distinct runIds reach REASON=reentry-limit; two do not.
function w2(check) {
  const s = X.sessionAt("outline", { audit: false });
  const runs = [];
  let g = null;
  for (let i = 1; i <= 3; i += 1) {
    if (i > 1) D.editPlan(s.sid, "outline", 30 + i);
    runs.push(S.settle(s.sid, "outline", "BLOCK"));
    g = gate(s.sid);
    check(`(w2) round ${i}: audit-block`, g.action === "audit-block", g.out || g.err);
    if (i === 2) check("(w2) control: two BLOCKs are not reentry-limit", !/reentry-limit/.test(g.reason), g.out);
  }
  check("(w2) three distinct runIds", new Set(runs).size === 3, D.show(runs));
  const rec = reentries(s.sid, "outline");
  check("(w2) three step_reentry events, one per run",
    rec.length === 3 && runs.every((r) => rec.some((e) => e.trigger_id === `audit:${r}`)), D.show(rec));
  check("(w2) third BLOCK: REASON reentry-limit", /reentry-limit/.test(g.reason), g.out);
  check("(w2) third BLOCK: hint names the approval sentinel", /WORKFLOW_REENTRY_APPROVED_outline/.test(g.hint), g.hint);
}

// w3: a failed step_reentry write keeps audit-block and names the failure in the hint.
function w3(check) {
  const s = X.sessionAt("outline", { audit: false });
  S.settle(s.sid, "outline", "BLOCK");
  const g = gate(s.sid, undefined, faultEnv());
  check("(w3) write failure: still audit-block (fail-closed)", g.action === "audit-block", g.out || g.err);
  check("(w3) write failure: hint names the reentry write failure",
    /reentry/i.test(g.hint) && /fail/i.test(g.hint), g.out || g.err);
  check("(w3) write failure: no step_reentry on disk", reentries(s.sid, "outline").length === 0, D.show(reentries(s.sid, "outline")));
}

// w4: audit-wait, CONTINUE and WARN write no step_reentry (the symmetric non-BLOCK actions).
function w4(check) {
  const s = X.sessionAt("outline", { audit: false });
  const a = gate(s.sid);
  check("(w4) unaudited: audit-wait", a.action === "audit-wait", a.out || a.err);
  check("(w4) audit-wait writes no step_reentry", reentries(s.sid).length === 0, D.show(reentries(s.sid)));
  try { S.finalize(s.sid, D.audit(s.sid).audit_run_id, "CONTINUE"); } catch (e) { check("(w4) finalize", false, e.message); }
  const c = gate(s.sid);
  check("(w4) CONTINUE: ask", c.action === "ask", c.out || c.err);
  check("(w4) CONTINUE writes no step_reentry", reentries(s.sid).length === 0, D.show(reentries(s.sid)));
  S.settle(s.sid, "outline", "WARN");
  const w = gate(s.sid);
  check("(w4) WARN: ask", w.action === "ask", w.out || w.err);
  check("(w4) WARN writes no step_reentry", reentries(s.sid).length === 0, D.show(reentries(s.sid)));
}

// capRounds(s, finalized) -> the runIds of three gate-armed runs, each followed by a plan edit;
// only the first `finalized` of them are settled BLOCK, the rest stay armed (non-terminal).
function capRounds(check, s, finalized) {
  const runs = [];
  for (let i = 1; i <= 3; i += 1) {
    const g = gate(s.sid);
    check(`(w5) fixture round ${i}: audit-wait`, g.action === "audit-wait", g.out || g.err);
    const id = D.audit(s.sid).audit_run_id;
    runs.push(id);
    if (i <= finalized) {
      try { S.finalize(s.sid, id, "BLOCK"); } catch (e) { check(`(w5) fixture round ${i}: finalize`, false, e.message); }
    }
    D.editPlan(s.sid, "outline", 50 + i);
  }
  return runs;
}

const PCA = X.tryRequire("hooks/lib/pre-confirm-audit");
const judgeOutline = (sid) => {
  try { return PCA.judgeStage(sid, "outline", { cwd: X.TDIR }) || {}; } catch (e) { return { state: "THROW:" + e.message }; }
};

// w5: only a BLOCK verdict on a runId writes a step_reentry, whatever path produced audit-block.
// cap-reached on a terminal BLOCK writes audit:<last runId> once; a judgment error and a
// cap-reached whose last run never settled carry no BLOCK verdict, so they write none.
function w5(check) {
  const a = X.sessionAt("outline", { audit: false });
  const runs = capRounds(check, a, 3);
  const ja = judgeOutline(a.sid);
  check("(w5) fixture: cap-reached on a terminal BLOCK", ja.state === "cap-reached" && ja.lastTerminal === true && ja.verdict === "BLOCK", D.show(ja));
  const ga = gate(a.sid);
  check("(w5) cap-reached BLOCK: audit-block", ga.action === "audit-block" && /cap-reached/.test(ga.reason), ga.out || ga.err);
  const recA = reentries(a.sid, "outline");
  check("(w5) cap-reached BLOCK: exactly one step_reentry", recA.length === 1, D.show(recA));
  check("(w5) cap-reached BLOCK: trigger_id audit:<last runId>, cause audit-block",
    recA.length === 1 && recA[0].trigger_id === `audit:${runs[2]}` && recA[0].cause === "audit-block", D.show([recA, runs[2]]));
  gate(a.sid);
  check("(w5) cap-reached BLOCK rerun: still one step_reentry", reentries(a.sid, "outline").length === 1, D.show(reentries(a.sid, "outline")));

  const b = X.sessionAt("outline", { audit: false });
  S.settle(b.sid, "outline", "BLOCK");
  const gb = gate(b.sid, undefined, D.throwEnv());
  check("(w5) judgment error: audit-block with REASON pre-confirm-audit:error",
    gb.action === "audit-block" && /pre-confirm-audit:error/.test(gb.reason), gb.out || gb.err);
  check("(w5) judgment error writes no step_reentry", reentries(b.sid).length === 0, D.show(reentries(b.sid)));

  const c = X.sessionAt("outline", { audit: false });
  capRounds(check, c, 2);
  const jc = judgeOutline(c.sid);
  check("(w5) fixture: cap-reached on a non-terminal last run", jc.state === "cap-reached" && jc.lastTerminal === false, D.show(jc));
  const gc = gate(c.sid);
  check("(w5) cap-reached non-terminal: audit-block", gc.action === "audit-block", gc.out || gc.err);
  check("(w5) cap-reached non-terminal writes no step_reentry", reentries(c.sid).length === 0, D.show(reentries(c.sid)));
}

module.exports = { w1, w2, w3, w4, w5, reentries };

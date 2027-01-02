"use strict";
// #3309 cases: accepting an unsettled plan-stage run that inherited the triggers of the run it replaced. The
// acceptance ends only the plan stage's wait; the inherited range stays unjudged and the next TR5 audit covers it.
// Runs are armed by the real writers in a real git repo, so each run has a full snapshot. Called from
// ../feature-2853-verdict-acceptance-tr123.js, which owns the case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const PM_SID = "33090000-0000-4000-8000-000000000004";
const CAUSES = Object.freeze({ TR4: "step-complete:write_code", TR5: "step-complete:user_verification", TR6: "cumulative-severity:error" });
const STEP_TR = Object.freeze({ clarify_intent: "TR1", outline: "TR2", detail: "TR3" });
const TR4_CHECKS =["detail-code", "scope-drift", "systemic-risk"];

// make({ F, SBO, AR, mod, TMP, ACC, handlerMsg, REASON, show }) -> the case functions.
function make({ F, SBO, AR, mod, TMP, ACC, handlerMsg, REASON, show }) {
  const PCA = mod("hooks/lib/pre-confirm-audit.js");
  const UVA = mod("hooks/workflow-gate/user-verified-audit.js");
  let repo = null;
  function repoDir() {
    if (repo) return repo;
    const dir = path.join(TMP, "repo-3309");
    fs.mkdirSync(dir);
    const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("config", "core.hooksPath", "/dev/null");
    fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("switch", "-qc", "feature/fixture");
    fs.writeFileSync(path.join(dir, "a.txt"), "b\n");
    git("commit", "-qam", "change");
    return (repo = dir);
  }
  const ctxOf = (sid) => ({ cwd: repoDir(), plans_dir: process.env.WORKFLOW_PLANS_DIR, plan_session_id: sid });
  const entryOf = (sid, run) => F.supState(sid).audit.ledger.find((e) => e.id === run);
  const accept = (sid, runId) => SBO.recordReviewedVerdictAcceptance(sid, { runId, reason: REASON, actor: "tester" });

  function planned(tag) {
    const sid = F.nextSid(tag);
    for (const s of ["clarify_intent", "outline", "detail"]) F.PAF.ensurePlan(sid, s);
    return sid;
  }
  // inherited(tag, tr, step) -> {sid, run}: a run of the plan step for a PM that replaced an unfinished run of tr.
  function inherited(tag, tr, step = "detail") {
    const sid = planned(tag);
    const first = AR.armAuditRun(sid, { tr_ids: [tr], cause: CAUSES[tr], launch_shown: true, ...ctxOf(sid) });
    assert.ok(first.ok, `fixture: ${show(first)}`);
    const r = PCA.armStage(sid, step, ctxOf(sid), { force: true, dest: PM_SID });
    assert.ok(r.ok && r.superseded_run_id === first.run_id, `fixture: the run replaced nothing: ${show(r)}`);
    const e = entryOf(sid, r.run_id);
    assert.deepStrictEqual(e.tr_ids, [STEP_TR[step], tr], "fixture: the trigger was inherited");
    assert.ok(e.freshness_key && Object.keys(e.artifact_keys).length && e.trigger_input_keys[STEP_TR[step]], `fixture: a full snapshot: ${show(e)}`);
    return { sid, run: r.run_id };
  }
  function assertRetired(sid, run, what, step = "detail") {
    const rec = F.overrides(sid).at(-1);
    assert.strictEqual(rec && rec.run_id, run, `${what}: ${show(rec)}`);
    assert.strictEqual(rec.verdict, "UNSETTLED", what);
    assert.strictEqual(rec.freshness_key, null, `${what}: no content pinned`);
    assert.strictEqual(rec.artifact_keys, null, `${what}: no content pinned`);
    assert.strictEqual(rec.trigger_key, entryOf(sid, run).trigger_input_keys[STEP_TR[step]], `${what}: the key of the run's own stage`);
    assert.strictEqual(entryOf(sid, run).outcome, "discarded-stale", what);
    assert.strictEqual(F.supState(sid).audit.audit_phase, "done", what);
    assert.strictEqual(PCA.judgeStage(sid, step, ctxOf(sid)).state, "accepted", `${what}: the plan stage passes`);
  }
  // The message owes the reader what stays unjudged, who judges it, and the command to go back to.
  function assertMessage(text, tr, what) {
    assert.ok(text.includes(tr), `${what}: names ${tr}: ${text}`);
    assert.match(text, /TR5 audit/, what);
    assert.match(text, /(re-?run|retry|again)[^]{0,120}command|command[^]{0,120}(re-?run|retry|again)/i, what);
  }

  function accepted(tr, step) {
    const { sid, run } = inherited(`inh${tr}`, tr, step);
    const r = accept(sid, run);
    assert.ok(r.ok, `refused: ${show(r)}`);
    assert.strictEqual(r.verdict, "UNSETTLED");
    assertRetired(sid, run, tr, step);
    assertMessage(r.message, tr, tr);
  }

  function tr5StaysClosed(tr, step) {
    const { sid, run } = inherited(`gate${tr}`, tr, step);
    const r = accept(sid, run);
    assert.ok(r.ok, `refused: ${show(r)}`);
    const judged = UVA.judgeUserVerifiedAudit(sid, repoDir());
    assert.strictEqual(judged.action, "arm", `the TR5 gate after the acceptance: ${show(judged)}`);
    UVA.launchAudit(judged);
    const audit = F.supState(sid).audit;
    assert.notStrictEqual(audit.audit_run_id, run, "a new run");
    const next = entryOf(sid, audit.audit_run_id);
    assert.deepStrictEqual(next.tr_ids, ["TR5"]);
    for (const c of TR4_CHECKS) assert.ok(next.sub_checks.includes(c), `${c} is judged: ${show(next.sub_checks)}`);
  }

  function throughTheRealHook() {
    const { sid, run } = inherited("hook", "TR4");
    const text = F.markHook(sid, `echo "<<${ACC.SENTINEL_NAME}: ${run} ${REASON}>>"`);
    assertRetired(sid, run, "hook");
    assertMessage(text, "TR4", "hook");
  }

  // A run whose cause is not its plan stage is refused even when it carries the stage's trigger.
  function otherOriginsStayRefused() {
    const rows = ["TR4", "TR5", "TR6"].map((tr) => [`${tr} origin that inherited TR3`, (sid) => {
      AR.armAuditRun(sid, { tr_ids: ["TR3"], cause: "pre-confirm:detail", launch_shown: false });
      return AR.armAuditRun(sid, { tr_ids: [tr], cause: CAUSES[tr], launch_shown: true });
    }, ["TR3", tr]]);
    rows.push(["a detail cause without TR3", (sid) => AR.armAuditRun(sid, { tr_ids: ["TR4"], cause: "pre-confirm:detail", launch_shown: true }), ["TR4"]]);
    for (const [name, arm, trs] of rows) {
      const sid = planned("origin");
      const run = arm(sid).run_id;
      assert.deepStrictEqual([...entryOf(sid, run).tr_ids].sort(), trs, `fixture: ${name}`);
      const r = accept(sid, run);
      assert.strictEqual(r.ok, false, `${name}: ${show(r)}`);
      assert.deepStrictEqual(F.overrides(sid), [], name);
      assert.strictEqual(F.supState(sid).audit.audit_phase, "pending", name);
    }
  }

  function pureStageRunKeepsItsSnapshot() {
    const sid = planned("pure");
    const run = PCA.armStage(sid, "detail", ctxOf(sid), { force: true, dest: PM_SID }).run_id;
    const msg = handlerMsg(sid, run, REASON);
    const rec = F.overrides(sid).at(-1);
    const e = entryOf(sid, run);
    assert.ok(rec && e.freshness_key, `${msg} ${show(rec)}`);
    assert.strictEqual(rec.freshness_key, e.freshness_key);
    assert.deepStrictEqual(rec.artifact_keys, e.artifact_keys);
  }

  return { accepted, tr5StaysClosed, throughTheRealHook, otherOriginsStayRefused, pureStageRunKeepsItsSnapshot };
}

module.exports = { make };

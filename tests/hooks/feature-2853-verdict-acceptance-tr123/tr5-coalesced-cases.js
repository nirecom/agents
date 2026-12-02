"use strict";
// #3170 S3 cases: a stage acceptance (the stage form, or the CONFIRM_* Allow recordStageCapAcceptance)
// of a coalesced TR3+TR5 run settles the TR3 stage but pins no content, so the TR5 gate's release rule
// (tr5Release, the one the user_verification gate and the pre-merge backstop share) stays closed; the
// run-id form keeps releasing it. Real recorder on seeded state. Called from
// ../feature-2853-verdict-acceptance-tr123.js, which owns the case markers.
const assert = require("node:assert");

const ARTIFACTS = Object.freeze({ intent: "h-intent", outline: "h-outline", detail: "h-detail" });
const IV = "k-iv-3170";

// make({ F, SBO, mod, setCounts, judgeDetail, REASON, show }) -> the case functions.
function make({ F, SBO, mod, setCounts, judgeDetail, REASON, show }) {
  const NF = mod("hooks/lib/null-freshness.js");

  // coalesced(id, verdict, nullKey) -> one terminal run carrying TR3 and TR5 with a full snapshot.
  function coalesced(id, verdict, nullKey) {
    return {
      id, outcome: "terminal", cause: "pre-confirm:TR3", tr_ids: ["TR3", "TR5"], verdict,
      freshness_key: nullKey ? null : "fk-3170-coalesced", artifact_keys: Object.assign({}, ARTIFACTS),
      trigger_input_keys: { TR3: IV, TR5: IV }, sub_checks: ["recurrence-patterns"], input_key: { "recurrence-patterns": "x" },
    };
  }
  function seedCapped(tag, r) {
    const sid = F.nextSid(tag);
    F.seedSup(sid, [r]);
    setCounts(sid, { TR3: 3 });
    return sid;
  }
  // The TR5 gate's answer on unchanged inputs: the current freshness equals the run's snapshot.
  function tr5Action(sid, r) {
    const freshness = { freshness_key: r.freshness_key, input_version: IV, artifact_keys: Object.assign({}, ARTIFACTS) };
    const tr5Run = F.supState(sid).audit.ledger.find((e) => e.id === r.id);
    return NF.tr5Release({ freshness, tr5Run, overrides: F.overrides(sid), unsettled: null, laterBlockExists: false }).action;
  }
  const stageForm = (sid) => SBO.recordReviewedVerdictAcceptance(sid, { stage: "detail", reason: REASON, actor: "tester" });
  const runIdForm = (sid, runId) => SBO.recordReviewedVerdictAcceptance(sid, { runId, reason: REASON, actor: "tester" });
  const capAllow = (sid, runId) => SBO.recordStageCapAcceptance(sid, { step: "detail", runId, reason: REASON, actor: "CONFIRM_DETAIL" });

  function stageFormOnCoalescedBlockKeepsTr5Closed() {
    for (const [tag, nullKey, closed] of [["non-null", false, "hold"], ["null", true, "arm"]]) {
      const r = coalesced("run-0091", "BLOCK", nullKey);
      const sid = seedCapped(`c1-${tag}`, r);
      assert.strictEqual(tr5Action(sid, r), closed, `[${tag}] precondition: the unaccepted BLOCK keeps the gate closed`);
      const res = stageForm(sid);
      assert.ok(res && res.ok, `[${tag}] stage form refused: ${show(res)}`);
      const rec = F.overrides(sid).at(-1);
      assert.strictEqual(rec && rec.run_id, "run-0091", `[${tag}] ${show(rec)}`);
      assert.strictEqual(rec.verdict, "BLOCK", `[${tag}]`);
      assert.strictEqual(rec.freshness_key, null, `[${tag}] no content pinned: ${show(rec)}`);
      assert.strictEqual(rec.artifact_keys, null, `[${tag}] no content pinned: ${show(rec)}`);
      assert.strictEqual(judgeDetail(sid).state, "accepted", `[${tag}] the TR3 stage is accepted`);
      assert.strictEqual(tr5Action(sid, r), closed, `[${tag}] the stage acceptance must not release the TR5 gate`);
    }
  }

  function capAllowOnCoalescedWarnNullKeyKeepsTr5Closed() {
    const r = coalesced("run-0092", "WARN", true);
    const sid = seedCapped("c2", r);
    const res = capAllow(sid, "run-0092");
    assert.ok(res && res.ok, `CONFIRM Allow refused: ${show(res)}`);
    const rec = F.overrides(sid).at(-1);
    assert.strictEqual(rec && rec.verdict, "WARN", show(rec));
    assert.strictEqual(rec.artifact_keys, null, `no content pinned: ${show(rec)}`);
    assert.strictEqual(judgeDetail(sid).state, "accepted", "the TR3 stage is accepted");
    assert.strictEqual(tr5Action(sid, r), "arm", "the null-key TR5 path must not be released by the stage acceptance");
  }

  function runIdFormOnCoalescedRunReleasesTr5() {
    for (const [tag, verdict, nullKey, stageFirst] of [
      ["block-non-null", "BLOCK", false, false], ["block-null", "BLOCK", true, false],
      ["block-non-null-after-stage", "BLOCK", false, true], ["block-null-after-stage", "BLOCK", true, true],
      ["warn-null-after-cap-allow", "WARN", true, true],
    ]) {
      const r = coalesced("run-0093", verdict, nullKey);
      const sid = seedCapped(`c3-${tag}`, r);
      if (stageFirst) {
        const first = verdict === "WARN" ? capAllow(sid, "run-0093") : stageForm(sid);
        assert.ok(first && first.ok, `[${tag}] stage acceptance refused: ${show(first)}`);
        assert.notStrictEqual(tr5Action(sid, r), "approve", `[${tag}] the stage acceptance alone keeps TR5 closed`);
      }
      const res = runIdForm(sid, "run-0093");
      assert.ok(res && res.ok, `[${tag}] run-id form refused: ${show(res)}`);
      const rec = F.overrides(sid).at(-1);
      assert.deepStrictEqual(rec.artifact_keys, ARTIFACTS, `[${tag}] the run-id form pins the snapshot: ${show(rec)}`);
      assert.strictEqual(rec.freshness_key, r.freshness_key, `[${tag}]`);
      assert.strictEqual(tr5Action(sid, r), "approve", `[${tag}] the run-id acceptance releases the TR5 gate`);
    }
  }

  function stageFormOnPureTr3RunPinsSnapshot() {
    const r = Object.assign(coalesced("run-0094", "WARN", false), { tr_ids: ["TR3"], trigger_input_keys: { TR3: IV } });
    const sid = seedCapped("c4", r);
    const res = stageForm(sid);
    assert.ok(res && res.ok, `stage form refused: ${show(res)}`);
    const rec = F.overrides(sid).at(-1);
    assert.strictEqual(rec.freshness_key, "fk-3170-coalesced", show(rec));
    assert.deepStrictEqual(rec.artifact_keys, ARTIFACTS, show(rec));
    assert.strictEqual(rec.trigger_key, IV, show(rec));
    assert.strictEqual(judgeDetail(sid).state, "accepted");
  }

  return {
    stageFormOnCoalescedBlockKeepsTr5Closed, capAllowOnCoalescedWarnNullKeyKeepsTr5Closed,
    runIdFormOnCoalescedRunReleasesTr5, stageFormOnPureTr3RunPinsSnapshot,
  };
}

module.exports = { make };

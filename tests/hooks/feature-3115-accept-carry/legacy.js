"use strict";
// Tests: hooks/workflow-run-tests/record-run.js
// Tags: TL2, run-tests, run-parts, baseline, accept-sentinel, legacy, scope:issue-specific, issue-3115
// #3115: a session whose accept was recorded before `failure_accepts` existed keeps complete through an
// unrelated pass, also when a dispatch was unsettled in between.
// The case markers sit in the dispatcher (feature-3115-accept-carry.js).

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const NEW_KEYS = ["failure_accepts", "run_parts_open", "unrunnable_tests"];
const NEW_PART_FIELDS = ["passed", "unrunnable_tests", "enumerated", "green", "absent", "root"];

module.exports = ({ test, X, K }) => {
  const { C } = K;

  // toLegacy(s) - rewrites the state as the pre-#3115 writers left it: no new key, no new part field, and
  // the accepted failure still listed in failing_tests.
  function toLegacy(s) {
    const st = X.F.raw(s.sid);
    st.events = st.events.filter((e) => !(e.kind === "step_annotation" && NEW_KEYS.includes(e.key)));
    for (const e of st.events) {
      if (e.kind !== "step_annotation" || e.key !== "run_parts" || !Array.isArray(e.value)) continue;
      e.value = e.value.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !NEW_PART_FIELDS.includes(k))));
    }
    st.events.forEach((e, i) => { e.seq = i + 1; });
    X.F.writeRaw(s.sid, st);
    if (s.kind === "unrunnable") {
      X.F.append(s.sid, [X.ann("unrunnable_count", 1), X.ann("unrunnable_runtimes", K.RUNTIME), X.ann("run_outcome", "unrunnable"),
        X.ann("unrunnable_accept_reason", X.TEXT)]);
    } else {
      const spec = K.KINDS[s.kind].spec;
      const [row] = X.classified(s.dir, [spec]);
      const cls = row.cls || "undetermined";
      const detail = row.detail || "unrunnable-at-base";
      X.F.append(s.sid, [X.ann("failing_tests", [s.path]), X.ann("failing_test_exits", { [s.path]: 1 }), X.ann("run_outcome", "pass"),
        X.ann("baseline_classification", { base: null, head: X.git(s.dir, "rev-parse", "HEAD"), seq: 1, entries: [{
          path: s.path, class: cls, detail, new_lines: { count: 0, head: [] }, base_observation: row.obs || "not-observed",
          attempted: true, scope: row.scope, scope_digest: row.digest }] })]
        .concat(s.kind !== "block" ? [] : [X.ann("unrunnable_accept_reason", X.TEXT),
          X.ann("baseline_block_accept", [{ path: s.path, class: cls, detail, scope: row.scope, digest: row.digest }])]));
    }
    assert.ok(!("failure_accepts" in X.rt(s.sid)), "fixture: no failure_accepts key");
    assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", K.KINDS[s.kind].basis], "fixture: the old state reads complete");
    return s;
  }

  // unsettledRun - a dispatch whose outcome arrives only after another command ran.
  function unsettledRun(s, args, res) {
    const { O } = K;
    const stem = O.placeOutcome(s.sid, require("../feature-2688-run-parts/route").outcomeArgs(s.dir, s.nextSeq(), args, res));
    const file = path.join(O.controlDir(s.sid), `${stem}.outcome.json`);
    fs.renameSync(file, `${file}.held`);
    O.hook(s.sid, "git status", 0, "");
    assert.strictEqual(X.rt(s.sid).status, "pending", "fixture: an unsettled dispatch reopens run_tests");
    fs.renameSync(`${file}.held`, file);
    O.hook(s.sid, "git status", 0, "");
    assert.ok(O.isIngested(s.sid, stem), "fixture: the outcome was ingested");
  }

  const groups = { toLegacy };
  groups.kept = () => {
    for (const kind of Object.keys(K.KINDS)) {
      test(`${kind} accept in the old form: an unrelated pass keeps complete, the basis and the disclosure`, () => {
        const s = toLegacy(K.accepted(kind, `old-${kind}`));
        K.kept(s, () => s.run([C], { pass: [C] }), "after an unrelated pass");
      });
    }
  };
  groups.unsettled = () => {
    for (const kind of Object.keys(K.KINDS)) {
      test(`${kind} accept in the old form: kept across an unsettled dispatch`, () => {
        const s = toLegacy(K.accepted(kind, `old-wait-${kind}`));
        K.kept(s, () => unsettledRun(s, [C], { pass: [C] }), "after the outcome arrived");
      });
    }
  };
  groups.notCovered = () => test("an UNRUNNABLE accept in the old form does not reach a new UNRUNNABLE test", () => {
    const s = toLegacy(K.accepted("unrunnable", "old-other"));
    s.run([C], K.unrunRes(C));
    assert.strictEqual(X.rt(s.sid).status, "pending");
    assert.deepStrictEqual((X.rt(s.sid).unrunnable_tests || []).map((u) => u.path), [C], "only the new test is left");
  });
  return groups;
};

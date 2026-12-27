"use strict";
// Fragment of tests/bin/feature-2708-candidate-store.js: what a survey records when it begins, ends
// or expires, and what an answer and a run record or refuse beyond the plain transitions.

const assert = require("node:assert");
const { test } = require("node:test");
const F = require("./fixture");

const NONE = "none";
const item = (number, category = "1") => ({ number, category, revision: "rev-1", fingerprint: "fp-1" });

// Runs `write` against one stored candidate in `state` and wants a refusal that writes nothing.
function refusedIn(state, reason, name, write) {
  test(`${name}: ${state} is refused`, () => {
    const w = F.single(state === NONE ? null : state);
    const before = w.bytes();
    F.refused(write(w.open()), reason, `${name}, ${state}`);
    assert.deepStrictEqual(w.bytes(), before, "nothing is written");
  });
}

function surveyRecord() {
  const round = (id, over = {}) => ({ id, started_at: null, targets: [7], done: [], ...over });
  const running = round("rd-1", { started_at: F.PREV, done: [7] });
  const CASES = [
    { name: "the first round starts with the survey", stored: null, given: round("rd-1"), want: round("rd-1", { started_at: F.iso(F.START) }) },
    { name: "a round that has a start keeps it", stored: null, given: round("rd-1", { started_at: F.PREV }), want: round("rd-1", { started_at: F.PREV }) },
    { name: "the same round keeps what is done since", stored: running, given: round("rd-1"), want: running },
    { name: "a new round takes the place of the old", stored: running, given: round("rd-2"), want: round("rd-2", { started_at: F.iso(F.START) }) },
    { name: "no retry issue ends the round", stored: running, given: null, want: null },
    { name: "a survey that says nothing about rounds", stored: running, given: undefined, want: running },
  ];
  for (const c of CASES) {
    test(`beginSurvey, round: ${c.name}`, () => {
      const w = F.world({ round: c.stored });
      F.accepted(w.open().beginSurvey({ id: "sv-1", ...F.survey([7]) }, { round: c.given }), c.name);
      assert.deepStrictEqual(w.open().state().round, c.want, c.name);
    });
  }

  for (const c of [{ id: "sv-9", reason: "survey-closed" }, { id: "constructor", reason: "survey-closed" }, { id: "sv-1", session: F.OTHER_SID, reason: "other-session" }]) {
    test(`closeSurvey: ${c.id}${c.session ? " of another session" : ", which is not open,"} is refused`, () => {
      const w = F.single("pending");
      const before = w.bytes();
      F.refused(w.open({ session: c.session || F.SID }).closeSurvey(c.id), c.reason, c.id);
      assert.deepStrictEqual(w.bytes(), before);
    });
  }

  test("survey: a result for an issue the survey does not hold is refused", () => {
    const w = F.world({ issues: { 7: F.row(), 8: F.row() }, surveys: { "sv-1": F.survey([8]) }, candidates: [F.candidate(7)] });
    const before = w.bytes();
    for (const result of [{ valid: true }, { missed: "screened" }]) F.refused(w.open().ingestOne(7, "rev-1", result, F.SEMANTIC), "survey-closed", "ingest");
    assert.deepStrictEqual(w.bytes(), before);
  });
}

function expiryRecord() {
  const owner = { session: F.SID, since: F.iso(F.NOW - 5 * F.HOUR) };
  const run = (at) => ({ write_started_at: at, last_step: "rationale comment", before: { issue: "fp-1", parent: null } });
  const FAILED = { reason: "run-expired", count: 1 };
  const CASES = [
    { name: "approved", over: { state: "approved" }, want: ["pending", null, null, { reason: "", count: 0 }, null] },
    { name: "executing, nothing written", over: { state: "executing", execution: run(null) }, want: ["pending", null, null, FAILED, null] },
    { name: "executing, a write started", over: { state: "executing", execution: run(F.LAST) }, want: ["partial", null, run(F.LAST), FAILED, F.PARENT] },
  ];
  for (const c of CASES) {
    test(`expire: what an expired candidate records (${c.name})`, () => {
      const w = F.world({ issues: { 7: F.row() }, candidates: [F.candidate(7, { owner, approved_parent: F.PARENT, ...c.over })] });
      assert.strictEqual(w.open().expire().action, "replaced", c.name);
      const got = w.open().candidate(7);
      assert.deepStrictEqual([got.state, got.owner, got.execution, got.last_failure, got.approved_parent], c.want, c.name);
      assert.strictEqual(w.open().expire().action, "kept", `${c.name}: nothing is left to expire`);
    });
  }

  for (const c of [{ name: "of the present round", round_id: "rd-1", done: [7] }, { name: "of an earlier round", round_id: "rd-0", done: [] }]) {
    test(`expire: a survey ${c.name} says why it was missed, and settles only its own round`, () => {
      const round = { id: "rd-1", started_at: F.PREV, targets: [7, 8], done: [] };
      const w = F.world({ issues: { 7: F.row() }, round, surveys: { "sv-1": F.survey([7], { round_id: c.round_id, started_at: owner.since }) } });
      assert.strictEqual(w.open().expire().action, "replaced", c.name);
      const s = w.open();
      assert.deepStrictEqual(F.issueRow(s, 7).missed, { count: 2, reason: "survey-expired" }, c.name);
      assert.deepStrictEqual(s.state().round, { ...round, done: c.done }, c.name);
    });
  }
}

function answers() {
  test("decide: the answer says which were approved, declined, and have to be asked again", () => {
    const w = F.world({
      issues: Object.fromEntries([7, 8, 9].map((n) => [n, F.row()])),
      candidates: [F.candidate(7), F.candidate(8), F.candidate(9, { category: "3" })],
    });
    const s = w.open();
    const { token } = s.present([item(7), item(8), item(9, "3")]);
    const lists = ({ approved, declined, askAgain }) => ({ approved, declined, askAgain });
    const first = s.decide({ token, category: "1", approve: [7, 9], decline: [8, 10] });
    assert.deepStrictEqual(lists(first), { approved: [7], declined: [8], askAgain: [9, 10] });
    const second = s.decide({ token, category: "1", approve: [7], decline: [] });
    assert.deepStrictEqual(lists(second), { approved: [], declined: [], askAgain: [7] }, "answered already");
    assert.deepStrictEqual(w.open().state().presentations[F.SID].answered, ["1"], "the category is listed once");
  });

  test("decide: an approval keeps the parent its own screen showed, a decline keeps none", () => {
    const CASES = [
      { n: 7, side: "approve", shown: { parent: F.PARENT }, onScreen: F.PARENT, want: F.PARENT },
      { n: 8, side: "approve", shown: { parent: { number: null, update: false } }, onScreen: { number: null, update: false }, want: { number: null, update: false } },
      { n: 9, side: "approve", shown: {}, onScreen: null, want: null },
      { n: 10, side: "decline", shown: { parent: F.PARENT }, onScreen: F.PARENT, want: null },
    ];
    const old = { approved_parent: { number: 99, update: true } };
    const w = F.world({ issues: Object.fromEntries(CASES.map((c) => [c.n, F.row()])), candidates: CASES.map((c) => F.candidate(c.n, old)) });
    const s = w.open();
    const { token } = s.present(CASES.map((c) => ({ ...item(c.n), ...c.shown })));
    const { candidates } = s.state().presentations[F.SID];
    const numbers = (side) => CASES.filter((c) => c.side === side).map((c) => c.n);
    F.accepted(s.decide({ token, category: "1", approve: numbers("approve"), decline: numbers("decline") }), "decide");
    for (const c of CASES) assert.deepStrictEqual([candidates[c.n].parent, s.candidate(c.n).approved_parent], [c.onScreen, c.want], `#${c.n}: screen, candidate`);
  });

  for (const state of ["approved", "declined", "executing", "partial"]) {
    test(`decide: a shown candidate that is ${state} is asked again and stays`, () => {
      const w = F.single(state);
      const s = w.open();
      const stored = s.candidate(7);
      const { token } = s.present([item(7)]);
      for (const side of ["approve", "decline"]) {
        assert.deepStrictEqual(s.decide({ token, category: "1", approve: [], decline: [], [side]: [7] }).askAgain, [7], side);
      }
      assert.deepStrictEqual([w.open().candidate(7), w.open().revision(7)], [stored, "rev-1"]);
    });
  }
}

function runRecord() {
  const seen = { issue: "fp-now", parent: { number: 60, hash: "target-1" } };
  for (const c of [{ name: "as the caller read it", before: seen, want: seen }, { name: "as the survey read it, without one", want: { issue: "fp-1", parent: null } }]) {
    test(`claim: the run keeps the issue ${c.name}`, () => {
      const w = F.single("approved");
      F.accepted(w.open().claim(7, "rev-1", c.before), c.name);
      assert.deepStrictEqual(w.open().candidate(7).execution, { write_started_at: null, last_step: "", before: c.want }, c.name);
    });
  }
  refusedIn("approved", "revision-changed", "claim with an old revision", (s) => s.claim(7, "rev-0"));

  for (const state of ["pending", "approved", "declined", "partial", NONE]) {
    refusedIn(state, "not-approved", "recordStep", (s) => s.recordStep(7, "rev-1", "write-start"));
  }
  for (const to of ["pending", "partial", "deleted"]) {
    const states = ["pending", "declined", "partial", NONE, ...(to === "pending" ? [] : ["approved"])];
    for (const state of states) refusedIn(state, "not-approved", `settle to ${to}`, (s) => s.settle(7, "rev-1", { to, reason: "aborted", step: "" }));
  }

  test("settle: a run ends in no other state, and the lock is free again after the error", () => {
    const w = F.single("executing");
    const s = w.open();
    const before = w.bytes();
    for (const to of ["approved", "declined", "executing", undefined]) assert.throws(() => s.settle(7, "rev-1", { to }), /settle/, `${to}`);
    assert.deepStrictEqual(w.bytes(), before);
    F.accepted(s.settle(7, "rev-1", { to: "pending", reason: "aborted" }), "the next write");
  });

  for (const c of [{ to: "pending", want: null }, { to: "partial", want: "evidence comment" }]) {
    test(`settle: a run that ends as ${c.to} without naming a step`, () => {
      const execution = { write_started_at: F.LAST, last_step: "evidence comment", before: seen };
      const w = F.single("executing", { over: { execution } });
      F.accepted(w.open().settle(7, "rev-1", { to: c.to, reason: "aborted" }), c.to);
      const got = w.open().candidate(7);
      assert.strictEqual(got.owner, null, "nobody owns it");
      assert.deepStrictEqual(got.execution, c.want && execution, "the record of the run");
    });
  }
}

function goneRecord() {
  for (const state of ["executing", "partial"]) refusedIn(state, "in-execution", "markStale", (s) => s.markStale(7, "rev-1", "evidence-changed"));
  refusedIn(NONE, "not-approved", "markStale", (s) => s.markStale(7, "rev-1", "evidence-changed"));
  for (const state of ["pending", "approved", "declined", "executing", NONE]) refusedIn(state, "not-partial", "resolve", (s) => s.resolve(7, { reverify: true }));

  test("markStale: the date taken back belongs to no survey, and is taken back once", () => {
    const w = F.single("pending");
    F.accepted(w.open().markStale(7, "rev-1", "evidence-changed"), "markStale");
    assert.deepStrictEqual(F.without(F.issueRow(w.open(), 7), "revision"), { last_deep: { at: F.PREV, survey_id: null }, previous_deep_at: null, missed: { count: 2, reason: "evidence-changed" } });
  });

  test("markStale: a tier-1 candidate takes back no date, not even one that belongs to no survey", () => {
    const last_deep = { at: F.PREV, survey_id: null };
    const w = F.single("pending", { make: F.tier1, issue: { last_deep, previous_deep_at: null } });
    F.accepted(w.open().markStale(7, "rev-1", "evidence-changed"), "markStale");
    const { last_deep: left, missed } = F.issueRow(w.open(), 7);
    assert.deepStrictEqual([left, missed], [last_deep, F.row().missed]);
  });

  // The deep result that makes the candidate starts the count over from `had`; sv-2 may miss after it.
  const had = { count: 2, reason: "screened" };
  const stale = (s) => s.markStale(7, s.revision(7), "evidence-changed");
  const reverify = (s, w) => {
    w.write("candidates/7.json", { ...s.candidate(7), state: "partial" });
    return s.resolve(7, { reverify: true });
  };
  const COUNTS = [
    { name: "markStale adds 1 to the count before the candidate", act: stale, want: { count: 3, reason: "evidence-changed" } },
    { name: "markStale adds 1 to the counts before and after the candidate", missedAfter: true, act: stale, want: { count: 4, reason: "evidence-changed" } },
    { name: "resolve gives back the count before the candidate", act: reverify, want: had },
    { name: "resolve gives back the counts before and after the candidate", missedAfter: true, act: reverify, want: { count: 3, reason: "evidence-missing" } },
  ];
  for (const c of COUNTS) {
    test(`missed count: ${c.name}`, () => {
      const w = F.world({ issues: { 7: F.row({ missed: had }) }, surveys: { "sv-1": F.survey([7]), "sv-2": F.survey([7]) } });
      const s = w.open();
      F.accepted(s.ingestOne(7, "rev-1", { candidate: F.candidate(7, { survey_id: "sv-1" }) }, F.SEMANTIC), "the candidate");
      assert.strictEqual(F.issueRow(s, 7).missed.count, 0, "the count starts over (control)");
      if (c.missedAfter) F.accepted(s.ingestOne(7, s.revision(7), { missed: "evidence-missing" }, { ...F.SEMANTIC, survey_id: "sv-2" }), "the later miss");
      F.accepted(c.act(s, w), c.name);
      assert.deepStrictEqual(F.without(F.issueRow(s, 7), "revision"), { last_deep: { at: F.LAST, survey_id: null }, previous_deep_at: null, missed: c.want }, "no other record of the count is left");
    });
  }
}

module.exports = { surveyRecord, expiryRecord, answers, runRecord, goneRecord };

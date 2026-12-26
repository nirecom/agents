"use strict";
// Fragment of tests/bin/feature-2708-candidate-store.js: the state transitions of the interface
// contract 4.3 — present / decide, claim / recordStep / settle, markStale, resolve and the 4-hour
// expiry. "none -> pending" and the arrival of a new result are in new-result-cases.js.
// Whether a claim passes the recheck is decided outside the store: "stays approved" is no store call.

const assert = require("node:assert");
const { test } = require("node:test");
const F = require("./fixture");

const item = (number, category = "1", revision = "rev-1") => ({ number, category, revision, fingerprint: "fp-1" });
const NOW_ISO = F.iso(F.NOW);

function pendings(categories) {
  const numbers = Object.keys(categories).map(Number);
  return F.world({
    issues: Object.fromEntries(numbers.map((n) => [n, F.row()])),
    candidates: numbers.map((n) => F.candidate(n, { category: categories[n] })),
  });
}

function decide() {
  test("decide: approve and decline move pending candidates and record who and when", () => {
    const w = pendings({ 7: "1", 8: "1", 9: "3" });
    const s = w.open();
    const { token } = s.present([item(7), item(8), item(9, "3")]);
    const shown = w.open().state().presentations[F.SID];
    assert.deepStrictEqual([shown.token, shown.at], [token, NOW_ISO]);
    assert.deepStrictEqual(Object.keys(shown.candidates).sort(), ["7", "8", "9"]);
    F.accepted(s.decide({ token, category: "1", approve: [7], decline: [8] }), "decide");
    const [c7, c8, c9] = [7, 8, 9].map((n) => w.open().candidate(n));
    assert.deepStrictEqual([c7.state, c7.owner], ["approved", { session: F.SID, since: NOW_ISO }]);
    assert.deepStrictEqual([c8.state, c8.declined_at], ["declined", NOW_ISO]);
    assert.strictEqual(c9.state, "pending", "the other category is untouched");
    assert.deepStrictEqual(w.open().state().presentations[F.SID].answered, ["1"]);
    for (const n of [7, 8]) assert.notStrictEqual(w.open().revision(n), "rev-1", `#${n}: new revision`);
  });

  test("decide: a candidate changed after the screen is neither approved nor declined", () => {
    for (const side of ["approve", "decline"]) {
      const w = pendings({ 7: "1", 8: "1" });
      const s = w.open();
      const { token } = s.present([item(7), item(8)]);
      F.accepted(s.ingestOne(8, s.revision(8), { candidate: F.tier1(8) }, F.TIER1), `${side}: #8 is replaced`);
      s.decide({ token, category: "1", approve: [], decline: [], [side]: [7, 8] });
      const want = side === "approve" ? "approved" : "declined";
      assert.deepStrictEqual([7, 8].map((n) => w.open().candidate(n).state), [want, "pending"], side);
    }
  });

  test("decide: a number shown under another category, or not shown, is not approved", () => {
    const w = pendings({ 7: "1", 8: "1", 9: "3" });
    const s = w.open();
    const { token } = s.present([item(7), item(9, "3")]);
    s.decide({ token, category: "1", approve: [8, 9], decline: [] });
    assert.deepStrictEqual([8, 9].map((n) => w.open().candidate(n).state), ["pending", "pending"]);
  });

  const TOKENS = [
    { name: "unknown token", session: F.SID, token: () => "nothing" },
    { name: "token of an earlier screen", session: F.SID, token: (old) => old },
    { name: "token of another session's screen", session: F.OTHER_SID, token: (_old, last) => last },
  ];
  for (const c of TOKENS) {
    test(`decide: ${c.name} changes nothing`, () => {
      const w = pendings({ 7: "1" });
      const s = w.open();
      const old = s.present([item(7)]).token;
      const last = s.present([item(7)]).token;
      assert.notStrictEqual(old, last, "each screen has its own token");
      const before = w.bytes();
      F.refused(w.open({ session: c.session }).decide({ token: c.token(old, last), category: "1", approve: [7], decline: [] }), "token-mismatch", c.name);
      assert.deepStrictEqual(w.bytes(), before, c.name);
      F.accepted(s.decide({ token: last, category: "1", approve: [7], decline: [] }), `${c.name}: the right token works (control)`);
      assert.strictEqual(w.open().candidate(7).state, "approved");
    });
  }
}

function claim() {
  test("claim: approved -> executing, owned by this session from now", () => {
    const w = F.single("approved");
    const s = w.open();
    F.moved(s, 7, s.claim(7), "rev-1", "claim");
    const c = w.open().candidate(7);
    assert.deepStrictEqual([c.state, c.owner], ["executing", { session: F.SID, since: NOW_ISO }]);
    assert.ok(c.execution && !c.execution.write_started_at && !c.execution.last_step, "nothing is written yet");
  });
  const REFUSALS = [
    { state: "pending", reason: "not-approved" }, { state: "declined", reason: "not-approved" }, { state: "partial" },
    { state: "executing" }, { state: null, reason: "not-approved" }, { state: "approved", session: F.OTHER_SID, reason: "other-session" },
  ];
  for (const c of REFUSALS) {
    const name = `${c.state || "none"}${c.session ? " of another session" : ""}`;
    test(`claim: ${name} is refused`, () => {
      const w = F.single(c.state);
      const before = w.bytes();
      F.refused(w.open({ session: c.session || F.SID }).claim(7), c.reason, name);
      assert.deepStrictEqual(w.bytes(), before, name);
    });
  }
}

function execution() {
  test("recordStep: write-start, then each finished step, along the revision chain", () => {
    const w = F.single("executing");
    const s = w.open();
    const a = s.recordStep(7, "rev-1", "write-start");
    F.moved(s, 7, a, "rev-1", "write-start");
    assert.strictEqual(w.open().candidate(7).execution.write_started_at, NOW_ISO);
    assert.strictEqual(w.open().candidate(7).execution.last_step, "", "write-start is no finished step");
    const b = s.recordStep(7, a.revision, "rationale comment");
    F.moved(s, 7, b, a.revision, "step");
    assert.deepStrictEqual(w.open().candidate(7).execution,
      { write_started_at: NOW_ISO, last_step: "rationale comment", before: { issue: "fp-1", parent: null } });
    const before = w.bytes();
    F.refused(s.recordStep(7, a.revision, "close-completed"), "revision-changed", "old revision");
    assert.deepStrictEqual(w.bytes(), before);
  });

  const SETTLES = [
    { name: "executing -> pending", to: { to: "pending", reason: "guard-refused", step: "" }, state: "pending" },
    { name: "executing -> partial", to: { to: "partial", reason: "write-failed", step: "rationale comment" }, state: "partial" },
    { name: "executing -> deleted", to: { to: "deleted", reason: "", step: "close-completed" }, state: null },
  ];
  for (const c of SETTLES) {
    test(`settle: ${c.name}`, () => {
      const w = F.single("executing", { over: { last_failure: { reason: "guard-refused", count: 1 } } });
      const s = w.open();
      F.moved(s, 7, s.settle(7, "rev-1", c.to), "rev-1", c.name);
      const got = w.open().candidate(7);
      assert.strictEqual(got ? got.state : null, c.state, c.name);
      if (c.state === "pending") assert.deepStrictEqual(got.last_failure, { reason: "guard-refused", count: 2 }, `${c.name}: failure counted`);
      if (c.state === "partial") assert.strictEqual(got.execution.last_step, "rationale comment", `${c.name}: last step`);
      assert.deepStrictEqual(F.without(F.issueRow(w.open(), 7), "revision"), F.without(F.row(), "revision"),`${c.name}: the issue row stays, dates and count unchanged`);
      const before = w.bytes();
      F.refused(s.settle(7, "rev-1", { to: "pending", reason: "aborted", step: "" }), "revision-changed", `${c.name}: settled already`);
      assert.deepStrictEqual(w.bytes(), before, `${c.name}: a second settle writes nothing`);
    });
  }

  // The schema writes an unused object as null, so a candidate that never failed may hold no failure record.
  for (const c of [{ from: "executing", to: "pending", parent: null }, { from: "approved", to: "pending", parent: null }, { from: "executing", to: "partial", parent: F.PARENT }]) {
    const name = `${c.from} -> ${c.to}, no failure recorded before`;
    test(`settle: ${name}: the first failure counts 1, the approved parent ${c.parent ? "stays" : "goes"}`, () => {
      const w = F.single(c.from, { over: { last_failure: null, approved_parent: F.PARENT } });
      const s = w.open();
      F.moved(s, 7, s.settle(7, "rev-1", { to: c.to, reason: "write-failed", step: "" }), "rev-1", name);
      const got = w.open().candidate(7);
      assert.deepStrictEqual([got.state, got.last_failure, got.approved_parent], [c.to, { reason: "write-failed", count: 1 }, c.parent], name);
    });
  }

  test("one candidate from arrival to done, and its late second result", () => {
    const w = F.single(null);
    const s = w.open();
    const a = s.ingestOne(7, "rev-1", { candidate: F.candidate(7, { survey_id: "sv-1" }) }, F.SEMANTIC);
    const { token } = s.present([item(7, "1", a.revision)]);
    s.decide({ token, category: "1", approve: [7], decline: [] });
    const b = s.claim(7);
    const c = s.recordStep(7, b.revision, "write-start");
    const d = s.recordStep(7, c.revision, "close-completed");
    F.moved(s, 7, s.settle(7, d.revision, { to: "deleted", reason: "", step: "close-completed" }), d.revision, "settle");
    assert.strictEqual(w.open().candidate(7), null);
    const before = w.bytes();
    F.refused(s.ingestOne(7, "rev-1", { candidate: F.candidate(7) }, F.SEMANTIC), "revision-changed", "late result");
    assert.deepStrictEqual(w.bytes(), before, "the executed candidate is not made again");
  });
}

const VERIFIED_LATER = { at: "2026-12-01T00:00:00.000Z", survey_id: "sv-later" };
const REVERTS = [
  { name: "the date came from this candidate's survey", issue: {}, at: F.PREV, count: 2 },
  { name: "there was no earlier date", issue: { previous_deep_at: null }, at: null, count: 2 },
  { name: "a later survey verified it", issue: { last_deep: VERIFIED_LATER, previous_deep_at: F.LAST }, at: VERIFIED_LATER.at, count: 1 },
  { name: "tier-1", make: F.tier1, issue: {}, at: F.LAST, count: 1 },
];

function stale() {
  for (const state of ["pending", "approved"]) {
    for (const c of REVERTS) {
      test(`markStale (${state}): ${c.name}`, () => {
        const w = F.single(state, { make: c.make, issue: c.issue });
        const s = w.open();
        const out = s.markStale(7, "rev-1", "evidence-changed");
        F.moved(s, 7, out, "rev-1", c.name);
        assert.strictEqual(out.action, "deleted", c.name);
        assert.strictEqual(w.open().candidate(7), null, `${c.name}: the candidate is gone`);
        const r = F.issueRow(w.open(), 7);
        assert.deepStrictEqual([F.lastDeepAt(r), r.missed.count], [c.at, c.count], `${c.name}: date and count`);
      });
    }
  }
  test("markStale: an old revision is refused", () => {
    const w = F.single("pending", { issue: { revision: "rev-2" } });
    const before = w.bytes();
    F.refused(w.open().markStale(7, "rev-1", "evidence-changed"), "revision-changed", "markStale");
    assert.deepStrictEqual(w.bytes(), before);
  });
}

function resolve() {
  const cases = [{ name: "plain", opts: {}, issue: {}, at: F.LAST },
    ...REVERTS.map((c) => ({ ...c, name: `reverify, ${c.name}`, opts: { reverify: true } }))];
  for (const c of cases) {
    test(`resolve: partial -> no candidate (${c.name})`, () => {
      const w = F.single("partial", { make: c.make, issue: c.issue });
      const s = w.open();
      F.moved(s, 7, s.resolve(7, c.opts), "rev-1", c.name);
      assert.strictEqual(w.open().candidate(7), null, c.name);
      const r = F.issueRow(w.open(), 7);
      assert.strictEqual(F.lastDeepAt(r), c.at, `${c.name}: date`);
      if (!c.opts.reverify) assert.strictEqual(r.missed.count, 1, `${c.name}: count`);
    });
  }
}

function expiry() {
  const wrote = (at, step = "") => ({ write_started_at: at, last_step: step, before: { issue: "fp-1", parent: null } });
  const LIMIT = 4 * F.HOUR;
  const CASES = [
    { name: "approved at 4 hours", state: "approved", age: LIMIT, want: "approved" },
    { name: "approved past 4 hours", state: "approved", age: LIMIT + 1, want: "pending" },
    { name: "executing at 4 hours", state: "executing", age: LIMIT, over: { execution: wrote(F.LAST) }, want: "executing" },
    { name: "executing past 4 hours, no write started", state: "executing", age: LIMIT + 1, over: { execution: wrote(null) }, want: "pending" },
    { name: "executing past 4 hours, a write started", state: "executing", age: LIMIT + 1, over: { execution: wrote(F.LAST, "rationale comment") }, want: "partial" },
    { name: "partial, however old", state: "partial", age: 100 * F.HOUR, want: "partial" },
    { name: "pending, however old", state: "pending", age: 100 * F.HOUR, want: "pending" },
    { name: "declined, however old", state: "declined", age: 100 * F.HOUR, want: "declined" },
  ];
  for (const c of CASES) {
    test(`expire: ${c.name}`, () => {
      const owner = { session: F.SID, since: F.iso(F.NOW - c.age) };
      const w = F.world({ issues: { 7: F.row() }, candidates: [F.candidate(7, { state: c.state, owner, ...c.over })] });
      const before = w.bytes();
      w.open({ session: F.OTHER_SID }).expire();
      const got = w.open().candidate(7);
      assert.strictEqual(got.state, c.want, c.name);
      if (c.want === c.state) return assert.deepStrictEqual(w.bytes(), before, `${c.name}: nothing is written`);
      assert.notStrictEqual(w.open().revision(7), "rev-1", `${c.name}: new revision`);
      if (c.want === "partial") assert.strictEqual(got.execution.last_step, "rationale comment", `${c.name}: last step kept`);
      const once = w.bytes();
      w.open().expire();
      assert.deepStrictEqual(w.bytes(), once, `${c.name}: a second expire writes nothing`);
      if (c.state === "executing") F.refused(w.open().recordStep(7, "rev-1", "write-start"), "revision-changed", `${c.name}: the old run cannot start writing`);
    });
  }

  for (const c of [{ name: "at 4 hours", age: LIMIT, closed: false }, { name: "past 4 hours", age: LIMIT + 1, closed: true }]) {
    test(`expire: a survey ${c.name}`, () => {
      const w = F.world({
        issues: { 7: F.row(), 8: F.row({ revision: "rev-9" }) }, surveys: { "sv-1": F.survey([7, 8], { started_at: F.iso(F.NOW - c.age) }) },
      });
      w.open({ session: F.OTHER_SID }).expire();
      const s = w.open();
      assert.strictEqual("sv-1" in s.state().surveys, !c.closed, `${c.name}: survey record`);
      assert.strictEqual(F.issueRow(s, 7).missed.count, c.closed ? 2 : 1, `${c.name}: an unanswered issue counts as missed`);
      assert.strictEqual(F.lastDeepAt(F.issueRow(s, 7)), F.LAST, `${c.name}: no date moves`);
      assert.deepStrictEqual(F.issueRow(s, 8), F.row({ revision: "rev-9" }), `${c.name}: an issue changed since the start is not counted`);
      if (!c.closed) return;
      const before = w.bytes();
      F.refused(s.ingestOne(7, s.revision(7), { valid: true }, F.SEMANTIC), "survey-closed", c.name);
      assert.deepStrictEqual(w.bytes(), before, `${c.name}: a later result writes nothing`);
    });
  }
}

module.exports = { decide, claim, execution, stale, resolve, expiry };

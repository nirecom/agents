"use strict";
// Tests: bin/sweep-issues/deep-order.js
// Tags: TL1, sweep-issues, deep-order, scope:issue-specific
// #2708: which issues the semantic sweep verifies next — quota, date order, and the round of the
// issues that keep missing a deep verification. Pure function, so no I/O is stubbed.
// Every same-day pair stays inside one calendar day in both UTC and JST.
// TL3 gap: the wiring from the stored dates and the live issue list is driven by the survey-flow test.
const { isolate } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { after, test } = require("node:test");

const SOURCE = "bin/sweep-issues/deep-order.js";
const restore = isolate();
after(restore);

function load(name) {
  let mod;
  try {
    mod = require(path.resolve(__dirname, "..", "..", SOURCE));
  } catch (e) {
    assert.fail(`${SOURCE} cannot be loaded: ${String(e.message).split("\n")[0]}`);
  }
  assert.strictEqual(typeof mod[name], "function", `${name} is exported`);
  return mod[name];
}

const STORE_CREATED = "2026-06-01T00:00:00.000Z";
const issue = (number, over = {}) => ({
  number, createdAt: "2026-01-01T03:00:00.000Z", lastDeepAt: "2026-07-01T03:00:00.000Z", missedCount: 0,
  suspicious: false, excluded: false, busy: false, closed: false, ...over,
});
const retry = (number, over = {}) => issue(number, { missedCount: 2, ...over });
const range = (from, n, make) => Array.from({ length: n }, (_, i) => make(from + i));
const round = (targets, done = [], id = "round-1") => ({ id, started_at: "2026-07-02T00:00:00.000Z", targets, done });
const select = (issues, over = {}) => load("selectDeep")({
  issues, round: null, count: 10, newRoundId: "round-new", storeCreatedAt: STORE_CREATED, ...over,
});
const slots = (out, slot) => out.selected.filter((s) => s.slot === slot).map((s) => s.number);
const sorted = (list) => list.slice().sort((a, b) => a - b);

// ---- quota: retry = max(1, floor(N / 5)), normal = the rest ----
const QUOTAS = [
  { name: "N=2", count: 2, normal: 1, retry: 1 },
  { name: "N=3", count: 3, normal: 2, retry: 1 },
  { name: "N=5", count: 5, normal: 4, retry: 1 },
  { name: "N=9, just below the second retry place", count: 9, normal: 8, retry: 1 },
  { name: "N=10", count: 10, normal: 8, retry: 2 },
  { name: "N=60", count: 60, normal: 48, retry: 12 },
];
for (const q of QUOTAS) {
  test(`quota ${q.name}`, () => {
    const out = select([...range(1, 70, issue), ...range(101, 70, retry)], { count: q.count });
    assert.deepStrictEqual(out.quota, { normal: q.normal, retry: q.retry }, `${q.name}: quota`);
    assert.deepStrictEqual(slots(out, "normal"), range(1, q.normal, (n) => n), `${q.name}: normal places`);
    assert.deepStrictEqual(slots(out, "retry"), range(101, q.retry, (n) => n), `${q.name}: retry places`);
    assert.deepStrictEqual(out.selected.map((s) => s.slot),
      [...Array(q.normal).fill("normal"), ...Array(q.retry).fill("retry")], `${q.name}: normal comes first`);
  });
}

// The plan guarantees a normal place at any N and the CLI refuses N < 2, so N=1 may be refused as a
// bad argument or give the place to the normal issue; it must never go to the retry issue.
test("quota N=1: the only place never goes to the retry issue", () => {
  const selectDeep = load("selectDeep");
  let out;
  try {
    out = selectDeep({ issues: [issue(1), retry(2)], round: null, count: 1, newRoundId: "r", storeCreatedAt: STORE_CREATED });
  } catch {
    return;
  }
  assert.deepStrictEqual(out.selected, [{ number: 1, slot: "normal" }]);
});

// ---- spare places ----
const SPARES = [
  { name: "no retry issue: its place goes to a normal issue", issues: range(1, 8, issue), count: 5, normal: [1, 2, 3, 4, 5], retry: [] },
  { name: "one retry issue for two places: the other place goes to a normal issue",
    issues: [...range(1, 12, issue), retry(20)], count: 10, normal: range(1, 9, (n) => n), retry: [20] },
  { name: "too few normal issues: the retry issues get no extra place",
    issues: [issue(1), ...range(20, 6, retry)], count: 10, normal: [1], retry: [20, 21] },
  { name: "retry issues alone still stay inside their quota", issues: range(20, 6, retry), count: 5, normal: [], retry: [20] },
  { name: "fewer issues than N: each is selected once", issues: [issue(1), issue(2), retry(3)], count: 60, normal: [1, 2], retry: [3] },
];
for (const c of SPARES) {
  test(`spare places: ${c.name}`, () => {
    const out = select(c.issues, { count: c.count });
    assert.deepStrictEqual(slots(out, "normal"), c.normal, `${c.name}: normal`);
    assert.deepStrictEqual(slots(out, "retry"), c.retry, `${c.name}: retry`);
    const places = Math.max(1, Math.floor(c.count / 5));
    assert.deepStrictEqual(out.quota, { normal: c.count - places, retry: places }, `${c.name}: quota is the split before spares move`);
  });
}

// ---- nothing to select ----
const EMPTY = [
  { name: "no issue at all", issues: [] },
  { name: "every issue excluded, busy or closed",
    issues: [issue(1, { excluded: true }), issue(2, { busy: true }), issue(3, { closed: true }), retry(4, { excluded: true }), retry(5, { busy: true })] },
];
for (const c of EMPTY) {
  test(`empty: ${c.name}`, () => assert.deepStrictEqual(select(c.issues).selected, [], c.name));
}

// ---- who may be selected, and in which slot ----
const SLOTS = [
  { name: "missedCount 0 is normal", target: issue(5), want: "normal" },
  { name: "missedCount 1 is still normal", target: issue(5, { missedCount: 1 }), want: "normal" },
  { name: "missedCount 2 is retry", target: issue(5, { missedCount: 2 }), want: "retry" },
  { name: "missedCount 3 is retry", target: issue(5, { missedCount: 3 }), want: "retry" },
  { name: "excluded normal issue", target: issue(5, { excluded: true }), want: null },
  { name: "excluded retry issue", target: retry(5, { excluded: true }), want: null },
  { name: "busy normal issue", target: issue(5, { busy: true }), want: null },
  { name: "busy retry issue", target: retry(5, { busy: true }), want: null },
  { name: "closed normal issue", target: issue(5, { closed: true }), want: null },
  { name: "closed retry issue", target: retry(5, { closed: true }), want: null },
];
for (const c of SLOTS) {
  test(`slot: ${c.name}`, () => {
    const out = select([c.target, issue(9)]);
    const got = out.selected.find((s) => s.number === 5);
    assert.strictEqual(got ? got.slot : null, c.want, c.name);
    assert.ok(out.selected.some((s) => s.number === 9), `${c.name}: the plain issue is selected (control)`);
  });
}

// ---- order; the same rules hold in both slots ----
const at = (day, hour = "03") => `2026-${day}T${hour}:00:00.000Z`;
const ORDERS = [
  { name: "older last deep date first", want: [3, 1, 2],
    issues: [[1, { lastDeepAt: at("07-02") }], [2, { lastDeepAt: at("07-03") }], [3, { lastDeepAt: at("07-01") }]] },
  { name: "same condition: ascending number, whatever the input order", want: [2, 7, 10], issues: [[10, {}], [2, {}], [7, {}]] },
  { name: "suspicious first at the same moment", want: [9, 1], issues: [[1, {}], [9, { suspicious: true }]] },
  { name: "suspicious first within the same day, although later by hours", want: [9, 1],
    issues: [[1, { lastDeepAt: at("07-01", "01") }], [9, { lastDeepAt: at("07-01", "10"), suspicious: true }]] },
  { name: "same day and condition: the hour does not decide, the number does", want: [5, 9],
    issues: [[5, { lastDeepAt: at("07-01", "10") }], [9, { lastDeepAt: at("07-01", "01") }]] },
  { name: "suspicious never overtakes an older day", want: [1, 9],
    issues: [[1, { lastDeepAt: at("07-01") }], [9, { lastDeepAt: at("07-02"), suspicious: true }]] },
  { name: "unverified before the store existed: one shared oldest date, creation dates ignored", want: [4, 8, 1],
    issues: [[8, { lastDeepAt: null, createdAt: at("01-05") }], [4, { lastDeepAt: null, createdAt: at("05-20") }], [1, { lastDeepAt: at("06-02") }]] },
  { name: "within that shared date suspicious comes first", want: [8, 4],
    issues: [[4, { lastDeepAt: null, createdAt: at("01-05") }], [8, { lastDeepAt: null, createdAt: at("05-20"), suspicious: true }]] },
  { name: "unverified, created after the store: ordered by its creation date", want: [1, 4, 2],
    issues: [[4, { lastDeepAt: null, createdAt: at("07-02") }], [1, { lastDeepAt: at("07-01") }], [2, { lastDeepAt: at("07-03") }]] },
  { name: "date put back to the previous one returns to that place", want: [6, 1, 2],
    issues: [[1, { lastDeepAt: at("07-01") }], [2, { lastDeepAt: at("07-05") }], [6, { lastDeepAt: at("06-15"), missedCount: 1 }]] },
  { name: "date put back to none returns to the oldest place", want: [6, 1],
    issues: [[1, { lastDeepAt: at("06-15") }], [6, { lastDeepAt: null, missedCount: 1 }]] },
];
for (const c of ORDERS) {
  test(`order (normal): ${c.name}`, () => {
    const out = select(c.issues.map(([n, over]) => issue(n, over)));
    assert.deepStrictEqual(slots(out, "normal"), c.want, c.name);
  });
  test(`order (retry): ${c.name}`, () => {
    const out = select(c.issues.map(([n, over]) => retry(n, { ...over, missedCount: 2 })), { count: 60 });
    assert.deepStrictEqual(slots(out, "retry"), c.want, c.name);
  });
}

test("a newer issue never takes the place of an older one", () => {
  const out = select([issue(1, { lastDeepAt: at("07-05"), suspicious: true }), issue(2, { lastDeepAt: at("07-01") }), issue(3, { lastDeepAt: at("07-02") })],
    { count: 2 });
  assert.deepStrictEqual(slots(out, "normal"), [2, 3]);
});

// ---- round of the retry issues ----
const NEW = "round-new";
const ROUNDS = [
  { name: "no round yet: starts one with every retry issue as a target", issues: [retry(1), retry(2)], round: null, want: { id: NEW, retry: [1], targets: [1, 2] } },
  { name: "goes on: a finished target is not selected again", issues: [retry(1), retry(2)], round: round([1, 2], [1]), want: { id: "round-1", retry: [2], targets: [1, 2] } },
  { name: "goes on although the finished target is older", want: { id: "round-1", retry: [2], targets: [1, 2] },
    issues: [retry(1, { lastDeepAt: null }), retry(2)], round: round([1, 2], [1]) },
  { name: "an issue that joined midway waits", issues: [retry(1), retry(3, { lastDeepAt: null })], round: round([1, 2]), want: { id: "round-1", retry: [1] } },
  { name: "every target finished: a new round takes the finished and the joined ones",
    issues: [retry(1), retry(3)], count: 10, round: round([1], [1]), want: { id: NEW, retry: [1, 3], targets: [1, 3] } },
  { name: "only an excluded target left: a new round starts",
    issues: [retry(1), retry(2, { excluded: true }), retry(3)], count: 10, round: round([1, 2], [1]), want: { id: NEW, retry: [1, 3] } },
  { name: "only a busy target left: a new round starts",
    issues: [retry(1), retry(2, { busy: true }), retry(3)], count: 10, round: round([1, 2], [1]), want: { id: NEW, retry: [1, 3] } },
  { name: "only a closed target left: a new round starts",
    issues: [retry(1), retry(2, { closed: true }), retry(3)], count: 10, round: round([1, 2], [1]), want: { id: NEW, retry: [1, 3] } },
  { name: "only a target missing from the open list left: a new round starts",
    issues: [retry(1), retry(3)], count: 10, round: round([1, 2], [1]), want: { id: NEW, retry: [1, 3] } },
  { name: "only a target that reached a valid deep left: a new round starts",
    issues: [retry(1), issue(2), retry(3)], count: 10, round: round([1, 2], [1]), want: { id: NEW, retry: [1, 3], normal: [2] } },
  { name: "an excluded target does not end a round that still has a selectable one",
    issues: [retry(1), retry(2, { excluded: true }), retry(3), retry(4)], round: round([1, 2, 3], [1]), want: { id: "round-1", retry: [3] } },
];
for (const c of ROUNDS) {
  test(`round: ${c.name}`, () => {
    const out = select(c.issues, { round: c.round, count: c.count || 5 });
    assert.ok(out.round, `${c.name}: a round is returned`);
    assert.strictEqual(out.round.id, c.want.id, `${c.name}: round id`);
    assert.deepStrictEqual(slots(out, "retry"), c.want.retry, `${c.name}: retry places`);
    assert.deepStrictEqual(slots(out, "normal"), c.want.normal || [], `${c.name}: a waiting retry issue never slips into a normal place`);
    if (c.want.targets) assert.deepStrictEqual(sorted(out.round.targets), c.want.targets, `${c.name}: targets`);
    if (c.want.id === NEW) assert.deepStrictEqual(out.round.done, [], `${c.name}: a new round has nothing done`);
    else {
      assert.deepStrictEqual(out.round.done, c.round.done, `${c.name}: selecting marks nothing done`);
      assert.strictEqual(out.round.started_at, c.round.started_at, `${c.name}: started_at is kept`);
    }
  });
}

test("round: one target left for two places gives the other place to a normal issue, not to a new round", () => {
  const out = select([...range(1, 12, issue), retry(21), retry(22), retry(23)], { count: 10, round: round([21, 22], [21]) });
  assert.strictEqual(out.round.id, "round-1");
  assert.deepStrictEqual(slots(out, "retry"), [22]);
  assert.deepStrictEqual(slots(out, "normal"), range(1, 9, (n) => n));
});

test("round: selecting and settling in turn visits every target once before any repeats", () => {
  const settleRound = load("settleRound");
  const issues = [retry(1), retry(2), retry(3)];
  const seen = [];
  let current = null;
  for (let i = 0; i < 4; i++) {
    const out = select(issues, { round: current, count: 5, newRoundId: `round-${i}` });
    const [n] = slots(out, "retry");
    seen.push([out.round.id, n]);
    current = settleRound(out.round, n);
  }
  assert.deepStrictEqual(seen, [["round-0", 1], ["round-0", 2], ["round-0", 3], ["round-3", 1]]);
});

// ---- settleRound ----
const SETTLES = [
  { name: "a target is added to done", round: round([1, 2], [1]), number: 2, done: [1, 2] },
  { name: "a number that is no target changes nothing", round: round([1, 2], [1]), number: 9, done: [1] },
  { name: "a target settled twice is listed once", round: round([1, 2], [1]), number: 1, done: [1] },
  { name: "the result of an earlier round, whose issue is no target now, changes nothing", round: round([5], [], "round-2"), number: 1, done: [] },
];
for (const c of SETTLES) {
  test(`settleRound: ${c.name}`, () => {
    const before = structuredClone(c.round);
    const out = load("settleRound")(c.round, c.number);
    assert.deepStrictEqual(out, { ...before, done: c.done }, c.name);
    assert.deepStrictEqual(c.round, before, `${c.name}: the given round is not rewritten`);
  });
}

test("settleRound: without a round there is still none", () => {
  assert.strictEqual(load("settleRound")(null, 1), null);
});

// ---- purity ----
const PURE = [
  { name: "round goes on", round: round([21, 22], [21]) },
  { name: "round starts over", round: round([21], [21]) },
  { name: "no round", round: null },
];
for (const c of PURE) {
  test(`inputs are not rewritten and the result repeats: ${c.name}`, () => {
    const input = { issues: [issue(9), issue(2, { lastDeepAt: null }), retry(22), retry(21), issue(5, { suspicious: true })], round: c.round };
    const before = structuredClone(input);
    const first = structuredClone(select(input.issues, { round: input.round }));
    assert.deepStrictEqual(input, before, `${c.name}: input unchanged`);
    assert.deepStrictEqual(select(input.issues, { round: input.round }), first, `${c.name}: same input, same result`);
  });
}

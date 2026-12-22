"use strict";
// Local-day boundary cases of tests/bin/feature-3328-qcd-kpi-daily.js (No case markers: the entry wraps each
// exported function in caseBegin/caseEnd): a value belongs to the host's local calendar day, not the UTC one.
// ./world.js pins TZ to Asia/Tokyo, so 00:30 local is the previous day in UTC on every machine.
const { test } = require("node:test");
const assert = require("node:assert");
const F = require("../feature-3228-qcd-kpi/fixture");
const D = require("./world");

const W = D.W;
const SRC = F.load("bin/lib/qcd-kpi/daily/sources.js");
const ctx = (o = {}) => ({ gh: o.gh || W.gh(), git: o.git || D.git(), now: o.now || D.NOW, roots: Object.assign({}, W.ROOTS) });
const find = (c, kpi, sub) => SRC.seriesList(c).find((x) => x.kpi === kpi && (x.sub || undefined) === sub);
// read(c, kpi, sub, from, to) -> the values in day order.
async function read(c, kpi, sub, from, to) {
  const rows = await find(c, kpi, sub).fetch({ from, to });
  assert.deepStrictEqual(rows.map((r) => r.day), D.days(from, to), "one entry per day of the range");
  return rows.map((r) => r.value);
}
const plus = (iso, minutes) => new Date(Date.parse(iso) + minutes * 60000).toISOString();
const early = (day) => plus(D.at(day, 0), 30); // 00:30 local
const late = (day) => plus(D.at(day, 23), 30); // 23:30 local

const PREV = "2026-12-02";
const DAY = "2026-12-03";
const commit = (iso) => [{ authoredDate: iso, committedDate: iso }];
const files = [{ path: "tests/bin/feature-x.js", additions: 50 }, { path: "bin/lib/x.js", additions: 100 }];
// The fix PR of issue 10, merged at 00:30 of DAY with a first commit 12 h before.
const fixPr = (at = early(DAY)) => W.pr(21, { mergedAt: at, closes: [10], title: "fix: early", files, commits: commit(plus(at, -720)) });
const incident = (at, ref) => W.issue(10, { state: "CLOSED", createdAt: plus(at, -600), closedAt: at, labelNames: ["type:incident"],
  closedByPullRequestsReferences: [ref] });

// [series id, sub, fixture -> ctx, values over PREV..DAY]
const GH_ROWS = [
  ["Q-CFR", undefined, () => ({ gh: W.gh({ prs: [W.pr(20, { mergedAt: D.at("2026-12-01"), closes: [10] }), fixPr()] }) }), [0, 1]],
  ["D-TTR", undefined, () => ({ gh: W.gh({ issues: [incident(early(DAY), { number: 21, mergedAt: early(DAY) })] }) }), [null, 10]],
  ["D-CLT", undefined, () => ({ gh: W.gh({ prs: [fixPr()] }) }), [null, 12]],
  ["C-TCR", undefined, () => ({ gh: W.gh({ prs: [fixPr()] }) }), [null, 0.5]],
  ["PR", "merged", () => ({ gh: W.gh({ prs: [fixPr()] }) }), [[], [{ number: 21, title: "fix: early" }]]],
];

// marginGh(issues, prs) -> a gh stub that honors `merged:a..b` the way GitHub does: both ends are UTC days.
function marginGh(issues, prs) {
  return (args) => {
    const m = args.join(" ").match(/merged:(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)/);
    const hit = (p) => p.mergedAt.slice(0, 10) >= m[1] && p.mergedAt.slice(0, 10) <= m[2];
    return W.gh({ issues, prs: m ? prs.filter(hit) : prs })(args);
  };
}
// [series id, sub, value of the one-day range holding the merge]; D-TTR's ref has no mergedAt, so it searches too.
const MARGIN_ROWS = [["Q-CFR", undefined, 1], ["D-TTR", undefined, 10], ["D-CLT", undefined, 12], ["C-TCR", undefined, 0.5],
  ["PR", "merged", [{ number: 21, title: "fix: early" }]]];
async function marginValue(kpi, sub, day, at) {
  const first = W.pr(20, { mergedAt: D.at("2026-11-25"), closes: [10] });
  const gh = marginGh([incident(at, { number: 21 })], [first, fixPr(at)]);
  return (await read(ctx({ gh }), kpi, sub, day, day))[0];
}

// [series id, fixture for a session running from t0, value of its day]
const SESSION_ROWS = [
  ["C-UWT", (t0) => W.session(11, { at: t0, records: W.prompts(2, t0) }), (v) => v === 2],
  ["C-RTT", (t0) => {
    const T = (m) => plus(t0, m);
    const ev = (step, m, seq) => ({ kind: "step_status", step, status: "complete", at: T(m), seq });
    W.session(21, { at: t0, events: [ev("research", 0, 1), ev("write_tests", 10, 2), ev("review_tests", 20, 3), ev("write_code", 30, 4)],
      records: [W.user(t0, "go"), W.assistant(T(12), "m-a", { input_tokens: 100 }), W.assistant(T(25), "m-b", { input_tokens: 300 })] });
  }, (v) => W.pct(v, 0.25)],
  ["C-RTR", (t0) => {
    const ev = (step, m, seq) => ({ kind: "step_status", step, status: "complete", at: plus(t0, m), seq });
    W.session(31, { at: t0, events: [ev("write_tests", 0, 1), ev("review_tests", 1, 2),
      { kind: "reset", from_step: "review_tests", at: plus(t0, 2), seq: 3 }, ev("review_tests", 3, 4)], records: [W.user(t0, "start")] });
  }, (v) => v === 1],
];

// Sessions starting on PREV (local) and ending on DAY, shortly after local midnight (still PREV in UTC).
const stepAt = (t0) => (step, m, seq) => ({ kind: "step_status", step, status: "complete", at: plus(t0, m), seq });
const OVERNIGHT_ROWS = [
  ["C-UWT", "transcript's last timestamp", () => {
    const t0 = D.at(PREV, 23);
    const start = plus(t0, 58); // 23:58, so the last prompt is at 00:02
    W.session(12, { at: start, records: W.prompts(2, start) });
  }, (v) => v === 2],
  ["C-RTT", "last state segment's end", () => {
    const t0 = D.at(PREV, 23);
    const ev = stepAt(t0);
    W.session(22, { at: t0, events: [ev("research", 0, 1), ev("write_tests", 10, 2), ev("review_tests", 80, 3), ev("write_code", 90, 4)],
      records: [W.user(t0, "go"), W.assistant(plus(t0, 12), "m-a", { input_tokens: 100 }), W.assistant(plus(t0, 85), "m-b", { input_tokens: 300 })] });
  }, (v) => W.pct(v, 0.25)],
  ["C-RTR", "last state segment's end", () => {
    const t0 = D.at(PREV, 23);
    const ev = stepAt(t0);
    W.session(32, { at: t0, events: [ev("write_tests", 0, 1), ev("review_tests", 1, 2),
      { kind: "reset", from_step: "review_tests", at: plus(t0, 2), seq: 3 }, ev("review_tests", 90, 4)], records: [W.user(t0, "start")] });
  }, (v) => v === 1],
];

module.exports = () => ({
  sessionEndDay() {
    for (const [kpi, source, fixture, ok] of OVERNIGHT_ROWS) {
      test(`3328 S8 boundary: ${kpi} counts an overnight session on the day it ended (${source}), not the day it started`, async () => {
        D.reset();
        fixture();
        const [started, ended] = await read(ctx(), kpi, undefined, PREV, DAY);
        assert.strictEqual(started, null, `${kpi} on the start day`);
        assert.ok(ok(ended), `${kpi} on the end day: ${ended}`);
      });
    }
  },

  ghBoundary() {
    test("3328 S8 boundary: the process runs in Asia/Tokyo, where 00:30 local is the previous UTC day", () => {
      assert.strictEqual(new Date(2026, 11, 3).getTimezoneOffset(), -540);
      assert.strictEqual(early(DAY).slice(0, 10), PREV);
    });
    test("3328 S8 boundary: D-OIS.in / .out count an open / close at 00:30 local on that local day", async () => {
      const gh = W.gh({ issues: [W.issue(1, { state: "CLOSED", createdAt: early(PREV), closedAt: early(DAY) })] });
      const c = ctx({ gh });
      assert.deepStrictEqual(await read(c, "D-OIS", "in", "2026-12-01", DAY), [0, 1, 0]);
      assert.deepStrictEqual(await read(c, "D-OIS", "out", "2026-12-01", DAY), [0, 0, 1]);
    });
    for (const [kpi, sub, fixture, want] of GH_ROWS) {
      test(`3328 S8 boundary: ${kpi} puts an event at 00:30 local on that local day`, async () => {
        assert.deepStrictEqual(await read(ctx(fixture()), kpi, sub, PREV, DAY), want);
      });
    }
    test("3328 S8 boundary: Q-XFD.in / .out and restorableFrom put a 00:30 local commit on that local day", async () => {
      const git = D.git({ ledger: [
        { sha: "c1", at: early("2026-12-03"), paths: ["tests/a.sh"] },
        { sha: "c2", at: early("2026-12-05"), paths: ["tests/a.sh", "tests/b.sh"] },
        { sha: "c3", at: early("2026-12-07"), paths: ["tests/b.sh"] },
      ] });
      const c = ctx({ git });
      assert.strictEqual(await find(c, "Q-XFD", "in").restorableFrom(D.NOW), "2026-12-03");
      assert.deepStrictEqual(await read(c, "Q-XFD", "in", "2026-12-04", "2026-12-07"), [0, 1, 0, 0]);
      assert.deepStrictEqual(await read(c, "Q-XFD", "out", "2026-12-04", "2026-12-07"), [0, 0, 0, 1]);
    });
    test("3328 S8 boundary: Q-ROP counts a 00:30 local reopen on that day and searches from the local midnight", async () => {
      const gh = W.gh({ issues: [W.issue(5, { reopenedAt: [early(DAY)] })] });
      assert.deepStrictEqual(await read(ctx({ gh }), "Q-ROP", undefined, PREV, DAY), [0, 1]);
      const since = gh.calls.flat().find((a) => a.startsWith("since="));
      assert.strictEqual(since, `since=${D.at(PREV, 0)}`);
    });
    test("3328 S8 boundary: Q-ORC counts a 00:30 local merge on that day; restorableFrom at 00:30 is the local yesterday", async () => {
      D.reset();
      W.session(1, { issues: [101], ledgers: { "test-review": [["HIGH", "open"]] } });
      const c = ctx({ gh: W.gh({ prs: [W.pr(101, { mergedAt: early(D.YESTERDAY), closes: [101] })] }) });
      assert.deepStrictEqual(await read(c, "Q-ORC", undefined, "2026-12-20", D.YESTERDAY), [0, 1]);
      assert.strictEqual(await find(c, "Q-ORC").restorableFrom(new Date(early(D.TODAY))), D.YESTERDAY);
    });
  },

  searchMargin() {
    test("3328 S8 boundary: the UTC `merged:` search still finds a merge at 00:30 local of the range's first day", async () => {
      for (const [kpi, sub, want] of MARGIN_ROWS) assert.deepStrictEqual(await marginValue(kpi, sub, DAY, early(DAY)), want, kpi);
    });
    test("3328 S8 boundary: west of UTC, the `merged:` search still finds a merge at 23:30 local of the range's last day", async () => {
      const tz = process.env.TZ;
      process.env.TZ = "America/Los_Angeles";
      try {
        const at = late(DAY);
        assert.strictEqual(at.slice(0, 10), "2026-12-04", "23:30 local is the next UTC day");
        for (const [kpi, sub, want] of MARGIN_ROWS) assert.deepStrictEqual(await marginValue(kpi, sub, DAY, at), want, kpi);
      } finally {
        process.env.TZ = tz;
      }
    });
  },

  sessionBoundary() {
    for (const [kpi, fixture, ok] of SESSION_ROWS) {
      test(`3328 S8 boundary: ${kpi} puts a session running from 00:30 local on that local day`, async () => {
        D.reset();
        fixture(early(DAY));
        const [before, value] = await read(ctx(), kpi, undefined, PREV, DAY);
        assert.strictEqual(before, null, `${kpi} on the UTC day`);
        assert.ok(ok(value), `${kpi} on the local day: ${value}`);
      });
    }
  },
});

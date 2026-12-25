"use strict";
// S8 daily-series source cases of tests/bin/feature-3328-qcd-kpi-daily.js (No case markers: the entry wraps each
// exported function in caseBegin/caseEnd). Assumed API: seriesList(ctx) with ctx {gh, git, now, roots} -> series
// {kpi, sub, good, restorableFrom(now) -> "YYYY-MM-DD", fetch({from, to}) -> Promise<[{day, value}]>}: one entry per
// local day of the range, value null = missing. A KPI with one series has a falsy sub. The merged-PR note series is
// {kpi: "PR", sub: "merged"} whose value is [{number, title}].
const { test } = require("node:test");
const assert = require("node:assert");
const F = require("../feature-3228-qcd-kpi/fixture");
const D = require("./world");

const W = D.W;
const SRC = F.load("bin/lib/qcd-kpi/daily/sources.js");
const DAY = F.load("bin/lib/qcd-kpi/daily/day.js");
const GHS = F.load("bin/lib/qcd-kpi/daily/sources-gh.js");
const SET = F.load("bin/lib/qcd-kpi/set.js");
const label = (s) => (s.sub ? `${s.kpi}.${s.sub}` : s.kpi);
const ctx = (o = {}) => ({ gh: o.gh || W.gh(), git: o.git || D.git(), now: o.now || D.NOW, roots: Object.assign({}, W.ROOTS) });
function find(c, kpi, sub) {
  const s = SRC.seriesList(c).find((x) => x.kpi === kpi && (sub ? x.sub === sub : !x.sub));
  assert.ok(s, `no series ${kpi}${sub ? "." + sub : ""}`);
  return s;
}
// valuesOf(rows, from, to) -> the values in day order; every day of the range must be present exactly once.
function valuesOf(rows, from, to) {
  const want = D.days(from, to);
  assert.deepStrictEqual(rows.map((r) => r.day).sort(), want, "one entry per day of the range");
  return want.map((d) => rows.find((r) => r.day === d).value);
}
const closedIssue = (n, created, closed) => W.issue(n, { state: "CLOSED", createdAt: D.at(created), closedAt: D.at(closed) });

module.exports = () => ({
  seriesCatalog() {
    test("3328 S8: the series list holds every daily series and its good direction (.in down, .out up, others the KPI's)", () => {
      const list = SRC.seriesList(ctx());
      const names = list.map(label);
      for (const n of ["D-OIS.in", "D-OIS.out", "Q-XFD.in", "Q-XFD.out", "Q-CFR", "Q-ROP", "Q-ORC", "D-TTR", "D-CLT", "C-TCR", "C-UWT", "C-RTT", "C-RTR", "C-RCT"]) {
        assert.ok(names.includes(n), `missing ${n} in ${names.join(",")}`);
      }
      const good = Object.fromEntries(list.map((s) => [label(s), s.good]));
      assert.deepStrictEqual([good["D-OIS.in"], good["D-OIS.out"], good["Q-XFD.in"], good["Q-XFD.out"]], ["down", "up", "down", "up"]);
      const v3 = SET.loadSet(require("node:path").join(F.ROOT, "bin/lib/qcd-kpi/sets/v3.json"));
      for (const id of ["Q-CFR", "Q-ROP", "D-TTR", "D-CLT", "C-RTR"]) assert.strictEqual(good[id], v3.kpis.find((k) => k.id === id).good, id);
      assert.strictEqual(good["C-RCT"], "down");
    });
    test("3328 S8: Q-ORC is restorable only from the day before now; Q-XFD from the first ledger commit's day", async () => {
      const git = D.git({ ledger: [{ sha: "a1", at: D.at("2026-12-03", 10), paths: ["tests/a.sh"] }] });
      const c = ctx({ git });
      assert.strictEqual(await find(c, "Q-ORC").restorableFrom(D.NOW), D.YESTERDAY);
      assert.strictEqual(await find(c, "Q-XFD", "in").restorableFrom(D.NOW), "2026-12-03");
    });
  },

  dOisInOut() {
    test("3328 S8: D-OIS.in / .out count the issues opened / closed per local day, zero-filled, only inside the range", async () => {
      const gh = W.gh({ issues: [closedIssue(1, "2026-12-01", "2026-12-03"), W.issue(2, { createdAt: D.at("2026-12-01", 9) }),
        W.issue(3, { createdAt: D.at("2026-12-03") }), W.issue(4, { createdAt: D.at("2026-11-28") }),
        closedIssue(5, "2026-11-01", "2026-12-10")] });
      const c = ctx({ gh });
      const range = { from: "2026-12-01", to: "2026-12-05" };
      assert.deepStrictEqual(valuesOf(await find(c, "D-OIS", "in").fetch(range), range.from, range.to), [2, 0, 1, 0, 0]);
      assert.deepStrictEqual(valuesOf(await find(c, "D-OIS", "out").fetch(range), range.from, range.to), [0, 0, 1, 0, 0]);
    });
    test("3328 S8 malformed: a gh failure rejects the fetch (no zero-filled range stands in for it)", async () => {
      const s = find(ctx({ gh: W.gh({ fail: true }) }), "D-OIS", "in");
      await assert.rejects(() => s.fetch({ from: "2026-12-01", to: "2026-12-05" }));
    });
  },

  qXfdInOut() {
    test("3328 S8: Q-XFD.in / .out are the xfail paths added / removed against the previous day's last snapshot", async () => {
      const git = D.git({ ledger: [
        { sha: "c1", at: D.at("2026-12-03", 10), paths: ["tests/a.sh", "tests/b.sh"] },
        { sha: "c2", at: D.at("2026-12-05", 10), paths: ["tests/a.sh", "tests/b.sh", "tests/c.sh"] },
        { sha: "c3", at: D.at("2026-12-05", 15), paths: ["tests/a.sh", "tests/c.sh"] },
        { sha: "c4", at: D.at("2026-12-07", 10), paths: ["tests/c.sh"] },
      ] });
      const c = ctx({ git });
      const range = { from: "2026-12-04", to: "2026-12-08" };
      assert.deepStrictEqual(valuesOf(await find(c, "Q-XFD", "in").fetch(range), range.from, range.to), [0, 1, 0, 0, 0]);
      assert.deepStrictEqual(valuesOf(await find(c, "Q-XFD", "out").fetch(range), range.from, range.to), [0, 1, 0, 1, 0]);
      assert.ok(git.calls.some((a) => a[0] === "log" && a.includes("tests/test-debt-ledger.tsv")), "reads the ledger's git history");
    });
    test("3328 S8: Q-XFD reads the ledger history of origin/main, not of the checked-out HEAD", async () => {
      const git = D.git({ ledger: [{ sha: "m1", at: D.at("2026-12-03", 10), paths: ["tests/a.sh", "tests/b.sh"] }],
        headLedger: [{ sha: "h1", at: D.at("2026-12-01", 10), paths: [] }, { sha: "h2", at: D.at("2026-12-04", 10), paths: ["tests/z.sh"] }] });
      const s = find(ctx({ git }), "Q-XFD", "in");
      assert.strictEqual(await s.restorableFrom(D.NOW), "2026-12-03");
      const range = { from: "2026-12-03", to: "2026-12-04" };
      assert.deepStrictEqual(valuesOf(await s.fetch(range), range.from, range.to), [2, 0]);
    });
    test("3328 S8 malformed: a git failure rejects the Q-XFD fetch", async () => {
      const s = find(ctx({ git: D.git({ fail: true }) }), "Q-XFD", "in");
      await assert.rejects(() => s.fetch({ from: "2026-12-04", to: "2026-12-08" }));
    });
  },

  eventDayCounts() {
    test("3328 S8: Q-ROP counts reopens on the day they happen; a later reopen leaves earlier days unchanged", async () => {
      const reopened = (n, ats) => W.issue(n, { state: "CLOSED", createdAt: D.at("2026-11-01"), closedAt: D.at("2026-12-05", 18), reopenedAt: ats.map((d) => D.at(d)) });
      const range = { from: "2026-12-01", to: "2026-12-05" };
      const before = W.gh({ issues: [reopened(5, ["2026-12-02", "2026-12-04"]), reopened(6, ["2026-12-04"])] });
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: before }), "Q-ROP").fetch(range), range.from, range.to), [0, 1, 0, 2, 0]);
      const early = { from: "2026-12-01", to: "2026-12-03" };
      const later = W.gh({ issues: [reopened(5, ["2026-12-02", "2026-12-04", "2026-12-09"]), reopened(6, ["2026-12-04", "2026-12-08"])] });
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: later }), "Q-ROP").fetch(early), early.from, early.to), [0, 1, 0]);
    });
    test("3328 S8: Q-CFR counts a fix PR on its merge day; a later fix leaves earlier days unchanged", async () => {
      const issues = [closedIssue(10, "2026-11-25", "2026-12-01")];
      const prs = [W.pr(20, { mergedAt: D.at("2026-12-01"), closes: [10] }), W.pr(21, { mergedAt: D.at("2026-12-03"), closes: [10] })];
      const range = { from: "2026-12-01", to: "2026-12-05" };
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: W.gh({ issues, prs }) }), "Q-CFR").fetch(range), range.from, range.to), [0, 0, 1, 0, 0]);
      const more = prs.concat(W.pr(22, { mergedAt: D.at("2026-12-07"), closes: [10] }));
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: W.gh({ issues, prs: more }) }), "Q-CFR").fetch(range), range.from, range.to), [0, 0, 1, 0, 0]);
    });
    test("3328 S8 boundary: Q-CFR counts a fix whose earlier PR merged over 90 days before, the same in a short and a long range", async () => {
      const issues = [closedIssue(10, "2026-06-10", "2026-07-01")];
      const prs = [W.pr(20, { mergedAt: D.at("2026-07-01"), closes: [10] }), W.pr(21, { mergedAt: D.at("2026-12-01"), closes: [10] })];
      const read = async (from, to) => {
        const c = ctx({ gh: W.gh({ issues, prs }), git: D.git({ rootAt: D.at("2026-06-01", 9) }) });
        return valuesOf(await find(c, "Q-CFR").fetch({ from, to }), from, to)[D.days(from, to).indexOf("2026-12-01")];
      };
      assert.deepStrictEqual([await read("2026-12-01", "2026-12-02"), await read("2026-09-01", "2026-12-02")], [1, 1]);
    });
  },

  medianAndSplit() {
    const commit = (iso) => [{ authoredDate: iso, committedDate: iso }];
    test("3328 S8: D-CLT is the median lead time (hours) of the PRs merged that day; a day without a merge is missing (null)", async () => {
      const prs = [W.pr(30, { mergedAt: D.at("2026-12-02", 12), commits: commit(D.at("2026-12-01", 12)) }),
        W.pr(31, { mergedAt: D.at("2026-12-02", 18), commits: commit(D.at("2026-12-02", 6)) })];
      const range = { from: "2026-12-02", to: "2026-12-03" };
      const v = valuesOf(await find(ctx({ gh: W.gh({ prs }) }), "D-CLT").fetch(range), range.from, range.to);
      assert.deepStrictEqual(v, [18, null]);
    });
    test("3328 S8: a gh search range is fetched in pieces of at most 30 days, each piece bounded on both ends", async () => {
      const gh = W.gh({ prs: [W.pr(30, { mergedAt: D.at("2026-11-02"), commits: commit(D.at("2026-11-01")) })] });
      await find(ctx({ gh }), "D-CLT").fetch({ from: "2026-10-01", to: "2026-12-09" });
      const dated = gh.calls.map((a) => a.join(" ").match(/\d{4}-\d{2}-\d{2}/g)).filter(Boolean);
      assert.ok(dated.length >= 3, `70 days need at least 3 searches, saw ${dated.length}`);
      for (const ds of dated) {
        assert.ok(ds.length >= 2, `a search names both ends of its range: ${ds.join(",")}`);
        const s = ds.slice().sort();
        assert.ok((Date.parse(s[s.length - 1]) - Date.parse(s[0])) / 86400000 <= 30, `piece ${s[0]}..${s[s.length - 1]} is over 30 days`);
      }
    });
    test("3328 S8: the merged-PR note series holds the number and title of each PR merged that day", async () => {
      const prs = [W.pr(40, { mergedAt: D.at("2026-12-02"), title: "fix: the fixture title" })];
      const rows = await find(ctx({ gh: W.gh({ prs }) }), "PR", "merged").fetch({ from: "2026-12-02", to: "2026-12-02" });
      assert.deepStrictEqual(rows.find((r) => r.day === "2026-12-02").value, [{ number: 40, title: "fix: the fixture title" }]);
    });
  },

  // The per-day value of every series the cases above leave out; each fixture sits inside one local day.
  ghDaySeries() {
    const DAY = "2026-12-02";
    const range = { from: DAY, to: "2026-12-03" };
    test("3328 S8: Q-ORC counts the merges of the day that left a MEDIUM+ concern open; a day without one reads 0", async () => {
      D.reset();
      W.session(1, { issues: [101], ledgers: { "test-review": [["MEDIUM", "open"]] } });
      W.session(2, { issues: [102], ledgers: { "detail-plan": [["HIGH", "open"]] } });
      W.session(3, { issues: [103], ledgers: { "test-review": [["LOW", "open"], ["HIGH", "resolved"]] } });
      W.session(4, { issues: [104], ledgers: { "test-review": [["HIGH", "open"]] } });
      const prs = [101, 102, 103].map((n) => W.pr(n, { mergedAt: D.at(D.YESTERDAY, 10), closes: [n] }))
        .concat(W.pr(104, { mergedAt: D.at("2026-12-20", 10), closes: [104] }));
      const y = { from: D.YESTERDAY, to: D.YESTERDAY };
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: W.gh({ prs }) }), "Q-ORC").fetch(y), y.from, y.to), [2]);
      const none = prs.filter((p) => p.number === 104);
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: W.gh({ prs: none }) }), "Q-ORC").fetch(y), y.from, y.to), [0]);
    });
    test("3328 S8: D-TTR is the median hours from an incident issue to its fix's merge that day; other issues and empty days are out", async () => {
      const merged = D.at(DAY, 20);
      const created = (h) => new Date(Date.parse(merged) - h * W.H).toISOString();
      const issues = [10, 30, 50].map((h, i) => W.issue(11 + i, { state: "CLOSED", closedAt: merged, createdAt: created(h), labelNames: ["type:incident"],
        closedByPullRequestsReferences: [{ number: 21 + i, mergedAt: merged }] }));
      issues.push(W.issue(14, { state: "CLOSED", closedAt: merged, createdAt: created(1000), closedByPullRequestsReferences: [{ number: 24, mergedAt: merged }] }));
      const prs = [21, 22, 23, 24].map((n, i) => W.pr(n, { mergedAt: merged, closes: [11 + i] }));
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: W.gh({ issues, prs }) }), "D-TTR").fetch(range), range.from, range.to), [30, null]);
    });
    test("3328 S8: C-TCR is the median test/code added-line ratio of the PRs merged that day; a .md-only PR and empty days are out", async () => {
      const files = (t, c, md = 0) => [{ path: "tests/bin/feature-x.js", additions: t }, { path: "bin/lib/x.js", additions: c }, { path: "docs/x.md", additions: md }];
      const prs = [W.pr(51, { mergedAt: D.at(DAY, 10), files: files(50, 100) }), W.pr(52, { mergedAt: D.at(DAY, 11), files: files(300, 100) }),
        W.pr(53, { mergedAt: D.at(DAY, 12), files: files(0, 40) }), W.pr(54, { mergedAt: D.at(DAY, 13), files: [{ path: "docs/y.md", additions: 90 }] }),
        W.pr(55, { mergedAt: D.at("2026-12-04", 10), files: [{ path: "docs/z.md", additions: 10 }] })];
      const wide = { from: DAY, to: "2026-12-04" };
      assert.deepStrictEqual(valuesOf(await find(ctx({ gh: W.gh({ prs }) }), "C-TCR").fetch(wide), wide.from, wide.to), [0.5, null, null]);
    });
  },

  sessionDaySeries() {
    const DAY = "2026-12-02";
    const range = { from: DAY, to: "2026-12-03" };
    const T = (m) => new Date(Date.parse(D.at(DAY, 9)) + m * 60000).toISOString();
    test("3328 S8: C-UWT is the median user waits of the sessions of that day; a day without a session is missing (null)", async () => {
      D.reset();
      W.session(11, { at: T(0), records: W.prompts(4, T(0)) });
      W.session(12, { at: T(60), records: W.prompts(1, T(60)) });
      W.session(13, { at: T(120), records: W.prompts(2, T(120)) });
      assert.deepStrictEqual(valuesOf(await find(ctx(), "C-UWT").fetch(range), range.from, range.to), [2, null]);
    });
    test("3328 S8: C-RTT is the weighted token share (%) inside review_tests of that day's sessions; an empty day is null", async () => {
      D.reset();
      const ev = (step, m, seq) => ({ kind: "step_status", step, status: "complete", at: T(m), seq });
      const A = W.assistant(T(12), "m-a", { input_tokens: 100 });
      W.session(21, { at: T(0), events: [ev("research", 0, 1), ev("write_tests", 10, 2), ev("review_tests", 20, 3), ev("write_code", 30, 4)],
        records: [W.user(T(1), "go"), A, A, W.assistant(T(25), "m-b", { output_tokens: 100 })],
        subagent: [Object.assign(W.assistant(T(15), "m-c", { input_tokens: 100 }), { isSidechain: true })] });
      const v = valuesOf(await find(ctx(), "C-RTT").fetch(range), range.from, range.to);
      assert.ok(W.pct(v[0], 200 / 700), `want 28.57 (%): ${JSON.stringify(v)}`);
      assert.strictEqual(v[1], null);
    });
    test("3328 S8: C-RTR is the median (review_tests segments - 1) of that day's sessions; an empty day is null", async () => {
      D.reset();
      const reentries = (n, k, base) => {
        const events = [{ kind: "step_status", step: "write_tests", status: "complete", at: T(base), seq: 1 }];
        for (let i = 0; i < n; i++) {
          events.push({ kind: "step_status", step: "review_tests", status: "complete", at: T(base + 2 * i + 1), seq: events.length + 1 });
          if (i < n - 1) events.push({ kind: "reset", from_step: "review_tests", at: T(base + 2 * i + 2), seq: events.length + 1 });
        }
        W.session(k, { at: T(base), events, records: [W.user(T(base), "start")] });
      };
      reentries(3, 31, 0);
      reentries(1, 32, 30);
      reentries(2, 33, 60);
      assert.deepStrictEqual(valuesOf(await find(ctx(), "C-RTR").fetch(range), range.from, range.to), [1, null]);
    });
  },

  dayHelpers() {
    test("3328 S8 boundary: dayShift / dayRange cross month, leap-day and year ends; an inverted range is empty", () => {
      assert.deepStrictEqual([DAY.dayShift("2026-12-31", 1), DAY.dayShift("2026-03-01", -1), DAY.dayShift("2024-03-01", -1), DAY.dayShift("2026-12-02", 0)],
        ["2027-01-01", "2026-02-28", "2024-02-29", "2026-12-02"]);
      assert.deepStrictEqual(DAY.dayRange("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
      assert.deepStrictEqual(DAY.dayRange("2026-12-02", "2026-12-02"), ["2026-12-02"]);
      assert.deepStrictEqual(DAY.dayRange("2026-12-05", "2026-12-04"), []);
    });
    test("3328 S8: localDay reads the host's local calendar from a Date, an ISO string or epoch ms; a non-time is null", () => {
      const late = new Date(2026, 11, 2, 23, 59, 59);
      assert.deepStrictEqual([DAY.localDay(late), DAY.localDay(late.toISOString()), DAY.localDay(late.getTime())], ["2026-12-02", "2026-12-02", "2026-12-02"]);
      assert.strictEqual(DAY.localDay(new Date(2026, 11, 3, 0, 0, 0)), "2026-12-03");
      for (const bad of ["not a time", NaN, new Date(NaN)]) assert.strictEqual(DAY.localDay(bad), null, String(bad));
    });
    test("3328 S8: dayStartMs / dayEndMs are the local midnights around the day", () => {
      assert.strictEqual(DAY.dayStartMs("2026-12-02"), new Date(2026, 11, 2).getTime());
      assert.strictEqual(DAY.dayEndMs("2026-12-31"), new Date(2027, 0, 1).getTime());
    });
    test("3328 S8 malformed: isDay accepts only a real YYYY-MM-DD day", () => {
      assert.deepStrictEqual(["2026-12-02", "2024-02-29", "2026-02-29", "2026-02-30", "2026-1-2", "2026-12-02T00:00", "", 20261202, null].map(DAY.isDay),
        [true, true, false, false, false, false, false, false, false]);
    });
  },

  ghQuery() {
    test("3328 S8: pieces() covers the range end to end with no gap or overlap, each piece at most 28 days", () => {
      const ps = GHS.pieces("2026-10-01", "2026-12-09");
      assert.strictEqual(ps[0][0], "2026-10-01");
      assert.strictEqual(ps[ps.length - 1][1], "2026-12-09");
      for (let i = 0; i < ps.length; i++) {
        assert.ok(DAY.dayRange(ps[i][0], ps[i][1]).length <= 28, JSON.stringify(ps[i]));
        if (i) assert.strictEqual(ps[i][0], DAY.dayShift(ps[i - 1][1], 1), `piece ${i} starts the day after piece ${i - 1}`);
      }
      assert.deepStrictEqual(GHS.pieces("2026-12-02", "2026-12-02"), [["2026-12-02", "2026-12-02"]]);
    });
    test("3328 S8: two series of one seriesList share one gh call; a failed call is not memoized, so the next fetch retries", async () => {
      const gh = W.gh({ issues: [W.issue(1, { createdAt: D.at("2026-12-02") })] });
      const c = ctx({ gh });
      const range = { from: "2026-12-01", to: "2026-12-03" };
      const list = SRC.seriesList(c);
      const of = (sub) => list.find((s) => s.kpi === "D-OIS" && s.sub === sub);
      await of("in").fetch(range);
      await of("out").fetch(range);
      assert.strictEqual(gh.calls.filter((a) => a[0] === "issue" && a[1] === "list").length, 1, JSON.stringify(gh.calls));
      let failed = 0;
      const flaky = (args) => { if (!failed) { failed += 1; throw new Error("gh: HTTP 502 (fixture)"); } return gh(args); };
      const s = SRC.seriesList(ctx({ gh: flaky })).find((x) => x.kpi === "D-OIS" && x.sub === "in");
      await assert.rejects(() => s.fetch(range));
      assert.deepStrictEqual(valuesOf(await s.fetch(range), range.from, range.to), [0, 1, 0]);
    });
  },
});

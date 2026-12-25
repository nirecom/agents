"use strict";
// Private cases of ../feature-2488-audit-test-debt-row-removal.js: the consecutive-PASS record that lets the
// test debt audit drop a flaky row: seven nights in a row, at most one step per calendar day, back to 0 on any
// FAIL. The record is a local file, so a missing or damaged one must read as "no record" and only delay a removal.
const { caseBegin, caseEnd } = require("../../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../feature-2488-audit-test-debt/_shared");

const F = () => S.lib("flaky-streak");
const P = "tests/a.sh";
const D0 = "2026-03-01";
const D1 = "2026-03-02";
const RUN = (over) => Object.assign({ fail: [], xfail: [], xpass: [], timeout: [], unrunnable: [], pass: [], skip: [], hits: [] }, over);
const RESULT = {
  PASS: RUN({ pass: [P] }),
  FAIL: RUN({ fail: [{ path: P, exit: 1 }] }),
  XFAIL: RUN({ xfail: [{ path: P, case: "c1" }] }),
  TIMEOUT: RUN({ timeout: [P] }),
  SKIP: RUN({ skip: [P] }),
  UNRUNNABLE: RUN({ unrunnable: [P] }),
  none: RUN({}),
};
const mapOf = (rec) => new Map(rec ? [[P, { count: rec[0], date: rec[1] }]] : []);
const recOf = (m) => (m.has(P) ? [m.get(P).count, m.get(P).date] : null);
const night = (rec, result, date) => F().nightStreaks({ streaks: mapOf(rec), paths: [P], run: RESULT[result], date });

// before / after records are [count, date] or null (no record); the audit always runs on D1.
const NIGHTS = [
  { name: "6 then a PASS on another day is due", before: [6, D0], result: "PASS", advanced: [7, D1], due: true, reset: [6, D0] },
  { name: "5 then a PASS on another day is not due", before: [5, D0], result: "PASS", advanced: [6, D1], due: false, reset: [5, D0] },
  { name: "8 then a PASS on another day is still due", before: [8, D0], result: "PASS", advanced: [9, D1], due: true, reset: [8, D0] },
  { name: "no record then a PASS counts 1", before: null, result: "PASS", advanced: [1, D1], due: false, reset: null },
  { name: "a PASS again on the same day adds nothing", before: [3, D1], result: "PASS", advanced: [3, D1], due: false, reset: [3, D1] },
  { name: "7 with a PASS again on the same day is due", before: [7, D1], result: "PASS", advanced: [7, D1], due: true, reset: [7, D1] },
  { name: "6 with a PASS again on the same day is not due", before: [6, D1], result: "PASS", advanced: [6, D1], due: false, reset: [6, D1] },
  { name: "a FAIL resets", before: [6, D0], result: "FAIL", advanced: [0, D1], due: false, reset: [0, D1] },
  { name: "a FAIL on the same day resets", before: [7, D1], result: "FAIL", advanced: [0, D1], due: false, reset: [0, D1] },
  { name: "an XFAIL on the same day resets", before: [7, D1], result: "XFAIL", advanced: [0, D1], due: false, reset: [0, D1] },
  { name: "a TIMEOUT on the same day resets", before: [7, D1], result: "TIMEOUT", advanced: [0, D1], due: false, reset: [0, D1] },
  { name: "a PASS later on the day of a reset adds nothing", before: [0, D1], result: "PASS", advanced: [0, D1], due: false, reset: [0, D1] },
  { name: "a PASS on the day after a reset counts 1", before: [0, D0], result: "PASS", advanced: [1, D1], due: false, reset: [0, D0] },
  { name: "a SKIP changes nothing", before: [6, D0], result: "SKIP", advanced: [6, D0], due: false, reset: [6, D0] },
  { name: "an UNRUNNABLE changes nothing", before: [6, D0], result: "UNRUNNABLE", advanced: [6, D0], due: false, reset: [6, D0] },
  { name: "no result changes nothing", before: [6, D0], result: "none", advanced: [6, D0], due: false, reset: [6, D0] },
];

caseBegin("night-streaks-table", "bin/lib/audit-test-debt/flaky-streak.js");
test("the removal needs seven nights", () => assert.equal(F().REQUIRED_NIGHTS, 7));
for (const { name, before, result, advanced, due, reset } of NIGHTS) {
  test(`nightStreaks: ${name}`, () => {
    const r = night(before, result, D1);
    assert.deepEqual(recOf(r.advanced), advanced, `${name}: advanced`);
    assert.deepEqual([...r.due], due ? [P] : [], `${name}: due`);
    assert.deepEqual(recOf(r.resetOnly), reset, `${name}: resetOnly`);
  });
}
caseEnd();

caseBegin("night-streaks-fail-wins-over-pass", "bin/lib/audit-test-debt/flaky-streak.js");
test("nightStreaks: a path with both a FAIL and a PASS in one run resets and is not due", () => {
  const r = F().nightStreaks({ streaks: mapOf([6, D0]), paths: [P], run: RUN({ pass: [P], fail: [{ path: P, exit: 1 }] }), date: D1 });
  assert.deepEqual([recOf(r.advanced), [...r.due]], [[0, D1], []]);
});
caseEnd();

caseBegin("night-streaks-forgets-unlisted-paths", "bin/lib/audit-test-debt/flaky-streak.js");
test("nightStreaks: a record whose path is not a flaky row is dropped from advanced, and its PASS is neither counted nor due", () => {
  const gone = "tests/gone.sh";
  const streaks = new Map([[P, { count: 2, date: D0 }], [gone, { count: 6, date: D0 }]]);
  const r = F().nightStreaks({ streaks, paths: [P], run: RUN({ pass: [P, gone] }), date: D1 });
  assert.deepEqual([...r.advanced], [[P, { count: 3, date: D1 }]]);
  assert.deepEqual([...r.due], []);
});
caseEnd();

caseBegin("night-streaks-leaves-input-alone", "bin/lib/audit-test-debt/flaky-streak.js");
test("nightStreaks: the given records are not changed", () => {
  const streaks = mapOf([6, D0]);
  F().nightStreaks({ streaks, paths: [P], run: RESULT.PASS, date: D1 });
  assert.deepEqual(recOf(streaks), [6, D0]);
});
caseEnd();

const GOOD = `${P}\t6\t${D0}`;
const READS = [
  { name: "one good row", text: `${GOOD}\n`, want: [P] },
  { name: "an empty file", text: "", want: [] },
  { name: "CRLF line ends", text: `${GOOD}\r\n`, want: [P] },
  { name: "a missing date", text: `tests/b.sh\t6\n${GOOD}\n`, want: [P] },
  { name: "a non-numeric count", text: `tests/b.sh\tsix\t${D0}\n${GOOD}\n`, want: [P] },
  { name: "a negative count", text: `tests/b.sh\t-1\t${D0}\n${GOOD}\n`, want: [P] },
  { name: "a malformed date", text: `tests/b.sh\t6\tyesterday\n${GOOD}\n`, want: [P] },
  { name: "an empty path", text: `\t6\t${D0}\n${GOOD}\n`, want: [P] },
  { name: "free text", text: `garbage\n${GOOD}\n`, want: [P] },
];

caseBegin("read-streaks-table", "bin/lib/audit-test-debt/flaky-streak.js");
test("readStreaks: a missing file has no records", () => {
  assert.equal(F().readStreaks(path.join(S.tmpDir("streak"), "none.tsv")).size, 0);
});
for (const { name, text, want } of READS) {
  test(`readStreaks: ${name}`, () => {
    const f = path.join(S.tmpDir("streak"), "flaky-streak.tsv");
    fs.writeFileSync(f, text);
    const got = F().readStreaks(f);
    assert.deepEqual([...got.keys()], want, name);
    if (want.length) assert.deepEqual(got.get(P), { count: 6, date: D0 }, name);
  });
}
caseEnd();

caseBegin("streaks-round-trip", "bin/lib/audit-test-debt/flaky-streak.js");
test("writeStreaks: rows are path, count and date, and read back the same; an empty map replaces the old rows", () => {
  const f = path.join(S.tmpDir("streak"), "flaky-streak.tsv");
  const m = new Map([[P, { count: 3, date: D0 }], ["tests/b.sh", { count: 0, date: D1 }]]);
  F().writeStreaks(f, m);
  assert.deepEqual(fs.readFileSync(f, "utf8").split("\n").filter(Boolean).sort(), [`${P}\t3\t${D0}`, `tests/b.sh\t0\t${D1}`]);
  assert.deepEqual(new Map([...F().readStreaks(f)].sort()), m);
  F().writeStreaks(f, new Map());
  assert.equal(F().readStreaks(f).size, 0);
});
caseEnd();

caseBegin("state-paths-name-the-streak-file", "bin/lib/audit-test-debt/flaky-streak.js");
test("statePaths: the record is flaky-streak.tsv in the node's state root", () => {
  const p = S.lib("state").statePaths({ cacheDir: S.tmpDir("cache"), node: "local" });
  assert.equal(p.flakyStreak, path.join(p.root, "flaky-streak.tsv"));
});
caseEnd();

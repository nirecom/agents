"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt.js: judge-heavy.js (thj_judge rows + TIMEOUT
// -> heavy entries, and TIMEOUT kept out of the xfail judgment) and judge-long.js (code HARD on
// tests/** over a real fixture history).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
// Assumed interface:
// - judge-heavy.parseHeavyJudge(thj_judge output) -> [{path, tier, basis, samples, median, timeouts, criteria}].
// - judge-heavy.judgeHeavy({ledger, node, run, heavyRows, newRange}) -> {entries} (this node's heavy set).
// - judge-long.judgeLong({repoDir, node, git, maxWalk = MAX_WALK}) -> {entries}; judge-long.MAX_WALK = 500.

const HARD = () => require(path.join(S.ROOT, "hooks", "lib", "size-limits.js")).LIMITS.code.hard;
const RUN = (over = {}) => Object.assign({ fail: [], xfail: [], xpass: [], timeout: [], unrunnable: [], hits: [] }, over);
const JUDGE_TEXT = "#heavy-judge reason=ok host=0000000000000000 suite_median=2 suite_files=3\n"
  + "tests/h.sh\tHARD\tabs\t3\t200\t0\tabs>150\ntests/w.sh\tWARN\tabs\t3\t100\t0\tabs>60\ntests/l.sh\t-\tabs\t3\t1\t0\t-\n";

caseBegin("judge-heavy-hard-and-timeout", "bin/lib/audit-test-debt/judge-heavy.js");
test("judge-heavy: tier HARD -> heavy (value = median); WARN and '-' are not heavy", () => {
  const H = S.lib("judge-heavy");
  const rows = H.parseHeavyJudge(JUDGE_TEXT);
  const r = H.judgeHeavy({ ledger: [], node: "local", run: RUN(), heavyRows: rows, newRange: "baseline" });
  assert.deepEqual(r.entries.map((e) => e.path), ["tests/h.sh"]);
  assert.equal(r.entries[0].kind, "heavy");
  assert.equal(String(r.entries[0].value), "200");
});
test("judge-heavy: a TIMEOUT file is heavy at once, without waiting for samples", () => {
  const H = S.lib("judge-heavy");
  const r = H.judgeHeavy({ ledger: [], node: "local", run: RUN({ timeout: ["tests/slow.sh"], fail: [{ path: "tests/slow.sh", exit: 124 }] }),
    heavyRows: [], newRange: "baseline" });
  assert.ok(S.find(r.entries, "tests/slow.sh"), JSON.stringify(r.entries));
});
caseEnd();

caseBegin("judge-heavy-existing-entry-cleared-kept-or-updated", "bin/lib/audit-test-debt/judge-heavy.js");
test("judge-heavy: an existing heavy row is dropped when measured below HARD, kept when unmeasured, updated in place when HARD", () => {
  const H = S.lib("judge-heavy");
  const old = (p) => S.entry({ kind: "heavy", path: p, range: "1111111..2222222", prs: "#11", value: "170" });
  const ledger = ["tests/h.sh", "tests/w.sh", "tests/l.sh", "tests/u.sh", "tests/few.sh"].map(old)
    .concat([S.entry({ kind: "heavy", node: "other", path: "tests/w.sh", value: "170" })]);
  const rows = H.parseHeavyJudge(JUDGE_TEXT + "tests/u.sh\t?\t-\t0\t-\t0\t-\ntests/few.sh\t-\tabs\t2\t1\t0\t-\n");
  const r = H.judgeHeavy({ ledger, node: "local", run: RUN(), heavyRows: rows, newRange: "baseline",
    rangeFor: () => "9999999..aaaaaaa", prsFor: () => "#99" });
  assert.deepEqual(r.entries.map((e) => e.path).sort(), ["tests/few.sh", "tests/h.sh", "tests/u.sh"], JSON.stringify(r.entries));
  for (const e of r.entries) assert.equal(e.node, "local", "another node's row is not this node's verdict");
  const h = S.find(r.entries, "tests/h.sh");
  assert.deepEqual([h.range, h.prs, String(h.value)], ["1111111..2222222", "#11", "200"], "HARD keeps range and prs, updates value");
  assert.equal(String(S.find(r.entries, "tests/u.sh").value), "170", "tier ? keeps the ledger's row untouched");
});
caseEnd();

caseBegin("judge-xfail-excludes-timeout", "bin/lib/audit-test-debt/judge-xfail.js");
test("judge-xfail: a TIMEOUT file (FAIL exit 124 + TIMEOUT) is left out of that run's xfail judgment", () => {
  const X = S.lib("judge-xfail");
  const r = X.judgeXfail({ ledger: [], node: "local", newRange: "baseline",
    run: RUN({ timeout: ["tests/slow.sh"], fail: [{ path: "tests/slow.sh", exit: 124 }] }),
    rerun: { "tests/slow.sh": { exit: 124, resDir: S.resDir("to") } } });
  assert.equal((r.entries || []).filter((e) => e.path === "tests/slow.sh").length, 0, JSON.stringify(r.entries));
});
caseEnd();

function longRepo() {
  const dir = S.newRepo("long");
  const hard = HARD();
  const c1 = S.commit(dir, { "tests/grow.sh": S.lines(10), "tests/born.js": S.lines(hard + 5) }, "add tests");
  const c2 = S.commit(dir, { "tests/grow.sh": S.lines(hard) }, "grow to the limit");
  const c3 = S.commit(dir, { "tests/grow.sh": S.lines(hard + 1) }, "grow past the limit");
  const c4 = S.commit(dir, {
    "tests/x.Tests.ps1": S.lines(hard + 1), "tests/p.py": S.lines(hard + 1), "tests/_archive/old.sh": S.lines(hard + 1),
    "tests/notes.txt": S.lines(hard + 1), "bin/big.sh": S.lines(hard + 1), "tests/small.sh": S.lines(3),
  }, "more files");
  return { dir, c1, c2, c3, c4 };
}

caseBegin("judge-long-targets-and-range", "bin/lib/audit-test-debt/judge-long.js");
test("judge-long: code HARD applies to tests/** sh/js/py/ps1 incl. .Tests.ps1, not _archive, not other types or dirs", () => {
  const J = S.lib("judge-long");
  const h = longRepo();
  const r = J.judgeLong({ repoDir: h.dir, node: "local", git: S.realGit });
  assert.deepEqual(r.entries.map((e) => e.path).sort(),
    ["tests/born.js", "tests/grow.sh", "tests/p.py", "tests/x.Tests.ps1"]);
  for (const e of r.entries) assert.equal(e.kind, "long");
  assert.equal(String(S.find(r.entries, "tests/grow.sh").value), String(HARD() + 1), "value = line count");
});
test("judge-long: range = newest commit still within HARD .. HEAD; over HARD since creation -> the creation commit", () => {
  const J = S.lib("judge-long");
  const h = longRepo();
  const r = J.judgeLong({ repoDir: h.dir, node: "local", git: S.realGit });
  assert.equal(S.find(r.entries, "tests/grow.sh").range, `${S.short(h.c2)}..${S.short(h.c4)}`);
  assert.equal(S.find(r.entries, "tests/born.js").range, `${S.short(h.c1)}..${S.short(h.c4)}`);
});
test("judge-long: a walk longer than the cap gives baseline; the default cap is 500 commits", () => {
  const J = S.lib("judge-long");
  assert.equal(J.MAX_WALK, 500);
  const h = longRepo();
  for (let i = 0; i < 3; i += 1) S.commit(h.dir, { "tests/grow.sh": S.lines(HARD() + 2 + i) }, `still over ${i}`);
  const r = J.judgeLong({ repoDir: h.dir, node: "local", git: S.realGit, maxWalk: 3 });
  assert.equal(S.find(r.entries, "tests/grow.sh").range, "baseline");
});
caseEnd();

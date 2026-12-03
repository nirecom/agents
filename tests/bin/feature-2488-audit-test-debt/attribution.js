"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt.js: attribution.js (range -> prs, and the
// range a record-less entry starts from). Fixture: a real git repo with a merged side branch so
// --first-parent has something to skip.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
// Assumed interface:
// - prsForRange(range, {git, cwd}) -> "#N,!N" (comma-joined) | a short SHA of a commit in the range | "-".
//   It reads each first-parent commit's subject and body: GitLab writes "See merge request <path>!N" in the body.
// - initialRange({kind, lastRun, head, samples, minSamples, judgedBefore}) -> "<from12>..<to12>" | "baseline" | null.

const sorted = (prs) => prs.split(",").sort();

function history() {
  const dir = S.newRepo("attr");
  const c0 = S.commit(dir, { "README": "0\n" }, "init");
  const c1 = S.commit(dir, { "a.txt": "1\n" }, "feat: one (#12)");
  S.sh(dir, "checkout", "-q", "-b", "side");
  S.commit(dir, { "side.txt": "s\n" }, "side work (#99)");
  S.sh(dir, "checkout", "-q", "main");
  // GitLab writes the merge request reference into the merge commit's body.
  S.sh(dir, "-c", "user.name=f", "-c", "user.email=f@invalid", "merge", "-q", "--no-ff", "side",
    "-m", "Merge branch 'side' into 'main'", "-m", "See merge request g/p!7");
  const c2 = S.sh(dir, "rev-parse", "HEAD");
  const c3 = S.commit(dir, { "b.txt": "3\n" }, "chore: no reference");
  return { dir, c0, c1, c2, c3 };
}

caseBegin("attribution-prs-from-first-parent-range", "bin/lib/audit-test-debt/attribution.js");
test("attribution: (#N) and See merge request !N of the first-parent commits in from..to become prs", () => {
  const A = S.lib("attribution");
  const h = history();
  const prs = A.prsForRange(`${S.short(h.c0)}..${S.short(h.c2)}`, { git: S.realGit, cwd: h.dir });
  assert.deepEqual(sorted(prs), ["!7", "#12"], `prs=${prs} (the side branch's #99 is not first-parent)`);
});
test("attribution: a range without any reference falls back to a short SHA of a commit in the range", () => {
  const A = S.lib("attribution");
  const h = history();
  const prs = A.prsForRange(`${S.short(h.c2)}..${S.short(h.c3)}`, { git: S.realGit, cwd: h.dir });
  assert.match(prs, /^[0-9a-f]{7,12}$/, `prs=${prs}`);
  assert.ok(h.c3.startsWith(prs), `${prs} is a prefix of the only commit in the range ${h.c3}`);
});
test("attribution: an empty range and baseline answer '-'", () => {
  const A = S.lib("attribution");
  const h = history();
  assert.equal(A.prsForRange(`${S.short(h.c3)}..${S.short(h.c3)}`, { git: S.realGit, cwd: h.dir }), "-");
  assert.equal(A.prsForRange("baseline", { git: S.realGit, cwd: h.dir }), "-");
});
caseEnd();

caseBegin("attribution-initial-range-and-baseline-timing", "bin/lib/audit-test-debt/attribution.js");
test("attribution: a new xfail entry starts at last-run; the first audit (no last-run) makes it baseline", () => {
  const A = S.lib("attribution");
  const lastRun = "a".repeat(40);
  const head = "b".repeat(40);
  assert.equal(A.initialRange({ kind: "xfail", lastRun, head }), `${"a".repeat(12)}..${"b".repeat(12)}`);
  assert.equal(A.initialRange({ kind: "xfail", lastRun: null, head }), "baseline");
});
test("attribution: heavy waits for samples>=min, is baseline the first time it gets there, then starts at last-run", () => {
  const A = S.lib("attribution");
  const lastRun = "c".repeat(40);
  const head = "d".repeat(40);
  const base = { kind: "heavy", lastRun, head, minSamples: 3 };
  assert.equal(A.initialRange(Object.assign({}, base, { samples: 2, judgedBefore: false })), null, "not judgeable yet");
  assert.equal(A.initialRange(Object.assign({}, base, { samples: 3, judgedBefore: false })), "baseline", "first time at min");
  assert.equal(A.initialRange(Object.assign({}, base, { samples: 5, judgedBefore: true })), `${"c".repeat(12)}..${"d".repeat(12)}`);
});
caseEnd();

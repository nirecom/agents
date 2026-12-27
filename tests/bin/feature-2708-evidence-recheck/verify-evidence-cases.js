"use strict";
// verify-evidence.js cases of tests/bin/feature-2708-evidence-recheck.js (#2708).
// lang-check: ignore -- the Japanese scope headings are the comment format under test.
// `path-not-gone` needs a claim that a path is gone; the result schema has no field for it, so the
// cases pass evidence.paths in the shape of the stored candidate and also name the path in the body.

const assert = require("node:assert");
const { test } = require("node:test");
const { DONE_AT, MISSING, load, comment } = require("./fixtures");

const OPERATIONS = {
  "tier-1": "completed", 1: "completed", 2: "completed", 3: "cancelled", 4: "migrated", 5: "scope-reduce", 6: "rewrite-paths", 7: "cancelled",
};
const NUMBERS = ["1", "2", "3", "4", "5", "6", "7"];

function expectOutcome(out, outcome, reason, name) {
  assert.ok(out && typeof out === "object", `${name}: a verdict is returned`);
  assert.deepStrictEqual({ outcome: out.outcome, reason: out.reason || "" }, { outcome, reason: reason || "" }, `${name}: verdict`);
}

function passingChecks(F) {
  for (const name of NUMBERS) {
    test(`verifyResult: category ${name} with its required evidence is ok`, () => {
      const w = F.world();
      const out = F.verify(name, { w });
      expectOutcome(out, "ok", "", `category ${name}`);
      assert.strictEqual(out.level, "deep", `category ${name}: level`);
      assert.deepStrictEqual(w.writes, [], `category ${name}: nothing is written`);
    });
  }
  test("verifyResult: the returned evidence carries states, times and hashes", () => {
    const one = F.verify("1", { over: { evidence: { commits: [F.sha.fix], issues: [41] } } }).evidence;
    assert.deepStrictEqual(one.prs.map((p) => [p.number, p.state, Date.parse(p.at)]), [[21, "MERGED", Date.parse(DONE_AT)]], "prs");
    assert.deepStrictEqual(one.issues.map((i) => [i.number, i.state, Date.parse(i.at)]), [[41, "CLOSED", Date.parse(DONE_AT)]], "issues");
    assert.deepStrictEqual(one.commits.map((c) => [c.sha, Date.parse(c.at)]), [[F.sha.fix, Date.parse(DONE_AT)]], "commits");
    assert.deepStrictEqual(one.files.map((f) => [f.path, f.line]), [["bin/app.sh", 2]], "files");
    assert.match(one.files[0].hash, /\S/, "a file hash");
    const [reported] = F.verify("2").evidence.tests;
    assert.strictEqual(reported.path, "tests/bin/reported.sh", "test path");
    assert.match(reported.hash, /\S/, "a test hash");
    const moved = F.verify("6").evidence.paths.map((p) => [p.path, p.state, p.target]);
    assert.deepStrictEqual(moved, [["bin/old-name.sh", "moved", "bin/new-name.sh"]], "paths");
  });
  test("verifyResult: a verdict of valid is returned as valid", () => {
    expectOutcome(F.verify("1", { over: { verdict: "valid", category: null, operation: null } }), "valid", "", "valid");
  });
}

function failedReasonChecks(F) {
  const target = (over) => ({ merge_into: { number: 42, overlap: "full", explanation: "item 1 covers it", ...over } });
  const file = (path, line) => ({ evidence: { files: [{ path, line }] } });
  const gone = (path, body = `rework ${path}`) => ({ over: { evidence: { paths: [{ path, state: "gone", target: null }] } }, body });
  const cases = [
    { name: "the PR is open", category: "1", over: { evidence: { prs: [22] } }, reason: "pr-not-merged" },
    { name: "the PR was closed without a merge", category: "1", over: { evidence: { prs: [24] } }, reason: "pr-not-merged" },
    { name: "one of two PRs is open", category: "1", over: { evidence: { prs: [21, 22] } }, reason: "pr-not-merged" },
    { name: "the PR was merged into another branch", category: "1", over: { evidence: { prs: [23] } }, reason: "pr-not-on-main" },
    { name: "a commit of main passes", category: "1", over: { evidence: { prs: [], commits: [F.sha.fix] } }, ok: true },
    { name: "no such commit", category: "1", over: { evidence: { prs: [], commits: ["f".repeat(40)] } }, reason: "commit-not-found" },
    { name: "the commit is not on main", category: "1", over: { evidence: { prs: [], commits: [F.sha.side] } }, reason: "commit-not-on-main" },
    { name: "a cited issue that exists passes", category: "1", over: { evidence: { issues: [41] } }, ok: true },
    { name: "no such issue", category: "1", over: { evidence: { issues: [MISSING] } }, reason: "issue-not-found" },
    { name: "the merge target is closed", category: "4", over: target({ number: 43 }), reason: "merge-target-closed" },
    { name: "the merge target is the issue itself", category: "4", over: target({ number: 7 }), reason: "merge-target-self" },
    { name: "the merge target covers a part only", category: "4", over: target({ overlap: "partial" }), reason: "merge-target-partial" },
    { name: "the last line passes", category: "1", over: file("bin/app.sh", 5), ok: true },
    { name: "a line after the last", category: "1", over: file("bin/app.sh", 6), reason: "line-out-of-range" },
    { name: "line 0", category: "1", over: file("bin/app.sh", 0), reason: "line-out-of-range" },
    { name: "an untracked file", category: "1", over: file("bin/untracked.sh", 1), reason: "file-not-tracked" },
    { name: "a file that is not there", category: "1", over: file("bin/none.sh", 1), reason: "file-not-tracked" },
    { name: "a path above the repo root", category: "1", over: file("../outside/out.sh", 1), reason: "outside-repo-root" },
    { name: "a linked directory that leaves the repo", category: "1", over: file("tests/link/out.sh", 1), reason: "outside-repo-root" },
    { name: "a deleted path passes as gone", category: "3", ...gone("bin/removed.sh"), ok: true },
    { name: "a moved path is not gone", category: "3", ...gone("bin/old-name.sh"), reason: "path-not-gone" },
    { name: "a path that is there is not gone", category: "3", ...gone("bin/app.sh"), reason: "path-not-gone" },
    { name: "a path that never existed is not gone", category: "3", ...gone("bin/never.sh"), reason: "path-not-gone" },
    { name: "a path unknown to a shallow history is not gone", category: "3", ...gone("bin/never.sh"), world: { shallow: true }, reason: "path-not-gone" },
    { name: "the PR lookup fails", category: "1", world: { fail: { "pr:21": true } }, reason: "lookup-failed" },
    { name: "the PR lookup times out", category: "1", world: { fail: { "pr:21": "timeout" } }, reason: "lookup-failed" },
    { name: "the cited issue lookup fails", category: "1", over: { evidence: { issues: [41] } }, world: { fail: { "issue:41": true } }, reason: "lookup-failed" },
    { name: "the merge target lookup fails", category: "4", world: { fail: { "issue:42": true } }, reason: "lookup-failed" },
  ];
  for (const { name, category, over, body, world, ok, reason } of cases) {
    test(`verifyResult reasons: ${name}`, () => {
      const out = F.verify(category, { over, body, w: F.world(world) });
      expectOutcome(out, ok ? "ok" : "failed", reason, name);
    });
  }
}

// GitHub names a merge oid that main lost when its history was rewritten; the commits are PR_COMMITS.
function rewrittenHistoryChecks(F) {
  const at = (seconds) => ({ mergedAt: new Date(Date.parse(DONE_AT) + seconds * 1000).toISOString() });
  const off = "pr-not-on-main";
  const cases = [
    { name: "one commit with the number and the time passes", pr: 61 },
    { name: "the oid is on another branch, the commit is on main", pr: 61, change: { mergeCommit: { oid: F.sha.side } } },
    { name: "GitHub names no merge commit", pr: 61, change: { mergeCommit: null } },
    { name: "merged 5 seconds after the commit", pr: 61, change: at(5) },
    { name: "merged 5 seconds before the commit", pr: 61, change: at(-5) },
    { name: "merged 6 seconds after the commit", pr: 61, change: at(6), reason: off },
    { name: "merged 6 seconds before the commit", pr: 61, change: at(-6), reason: off },
    { name: "merged a day after the commit", pr: 61, change: at(86400), reason: off },
    { name: "the commit has a longer number", pr: 178, reason: off },
    { name: "the number is in the middle of the subject", pr: 62, reason: off },
    { name: "the number is in the body only", pr: 63, reason: off },
    { name: "two commits with the number and the time", pr: 64, reason: off },
    { name: "two commits with the number, one with the time", pr: 65 },
    { name: "no merge time", pr: 61, change: { mergedAt: null }, reason: off },
    { name: "no merge time is not the epoch", pr: 66, change: { mergedAt: null }, reason: off },
    { name: "an unreadable merge time", pr: 61, change: { mergedAt: "soon" }, reason: off },
    { name: "git log fails", pr: 61, fail: { "pr-log": true }, reason: "lookup-failed" },
    { name: "git log does not start", pr: 61, fail: { "pr-log": "timeout" }, reason: "lookup-failed" },
    { name: "git merge-base does not start", pr: 61, fail: { "merge-base": "timeout" }, reason: "lookup-failed" },
  ];
  for (const { name, pr, change, fail = {}, reason } of cases) {
    test(`verifyResult rewritten history: ${name}`, () => {
      const w = F.world({ fail });
      Object.assign(w.prs[pr], change);
      expectOutcome(F.verify("1", { over: { evidence: { prs: [pr] } }, w }), reason ? "failed" : "ok", reason, name);
    });
  }
}

// A "valid" verdict can delete a stored candidate, so what it cites must exist. A result that cites a
// correct file is the case "a verdict of valid is returned as valid" above.
function validVerdictChecks(F) {
  const file = (path, line, more) => ({ body_quote: "", files: [{ path, line }], ...more });
  const quoted = F.CATEGORIES[7].evidence;
  const blocked = `it is broken\n<user>\n${quoted.body_quote}\n</user>\n`;
  const unfinished = { prs: [22], issues: [MISSING], tests: ["tests/bin/reported.sh"] };
  const cases = [
    { name: "a file that is not there", evidence: file("bin/none.sh", 1), reason: "file-not-tracked" },
    { name: "a line after the last", evidence: file("bin/app.sh", 6), reason: "line-out-of-range" },
    { name: "a path above the repo root", evidence: file("../outside/out.sh", 1), reason: "outside-repo-root" },
    { name: "the file lookup fails", evidence: file("bin/app.sh", 2), fail: { "ls-files": true }, reason: "lookup-failed" },
    { name: "the quote is in the body", evidence: quoted },
    { name: "the quote is not in the body", evidence: quoted, body: "it is broken", reason: "evidence-missing" },
    { name: "the quote is in a <user> block only", evidence: quoted, body: blocked, reason: "evidence-missing" },
    { name: "an open PR, an unread issue and a failing test are not asked", evidence: file("bin/app.sh", 2, unfinished) },
    { name: "off main a missing file is not asked", evidence: file("bin/none.sh", 1), checkout: F.offMain },
    { name: "off main a missing quote is not asked", evidence: quoted, body: "it is broken", checkout: F.offMain },
  ];
  for (const { name, evidence, body, fail = {}, checkout, reason } of cases) {
    test(`verifyResult valid: ${name}`, () => {
      const w = F.world({ fail, tests: { "tests/bin/reported.sh": "not-pass" } });
      const over = { verdict: "valid", category: null, operation: null, evidence };
      expectOutcome(F.verify("7", { over, body, w, checkout }), reason ? "failed" : "valid", reason, name);
    });
  }
}

function requiredEvidenceChecks(F) {
  const cases = [
    { name: "1 without a PR or a commit", category: "1", evidence: { prs: [] } },
    { name: "1 without a file and line", category: "1", evidence: { files: [] } },
    { name: "2 without a test", category: "2", evidence: { tests: [], files: [F.APP] } },
    { name: "2 with a test the issue does not report", category: "2", body: "tests/bin/other.sh fails" },
    { name: "2 with a file outside tests/", category: "2", body: "bin/app.sh fails", evidence: { tests: ["bin/app.sh"] } },
    { name: "3 with a file only", category: "3", evidence: { commits: [], files: [F.APP] } },
    { name: "4 without a merge target", category: "4", over: { merge_into: null } },
    { name: "4 without an explanation", category: "4", over: { merge_into: { number: 42, overlap: "full", explanation: "" } } },
    { name: "5 without a done item", category: "5", over: { done: [] } },
    { name: "5 without a remaining item", category: "5", over: { remaining: [] } },
    { name: "7 without a quote or a file", category: "7", evidence: { body_quote: "", issues: [41] } },
    { name: "7 with a quote that is not in the body", category: "7", evidence: { body_quote: "only a trial" } },
  ];
  for (const { name, category, over, evidence, body } of cases) {
    test(`verifyResult required evidence: category ${name}`, () => {
      const out = F.verify(category, { over: { ...over, evidence }, body });
      expectOutcome(out, "failed", "evidence-missing", name);
    });
  }
  test("verifyResult required evidence: category 7 passes on the place that made the dummy", () => {
    expectOutcome(F.verify("7", { over: { evidence: { body_quote: "", files: [F.APP] } } }), "ok", "", "7 with a file");
  });
}

function operationChecks(F) {
  test("CATEGORY_OPERATIONS pairs every category with one operation", () => {
    assert.deepStrictEqual({ ...load("bin/sweep-issues/verify-evidence.js").CATEGORY_OPERATIONS }, OPERATIONS);
  });
  for (const name of NUMBERS) {
    test(`verifyResult operations: category ${name} refuses every other operation`, () => {
      for (const operation of new Set(Object.values(OPERATIONS))) {
        if (operation === OPERATIONS[name]) continue;
        expectOutcome(F.verify(name, { over: { operation } }), "failed", "operation-mismatch", `${name} with ${operation}`);
      }
    });
  }
}

function displayOnlyChecks(F) {
  const user = "see bin/old-name.sh here\n<user>\nkeep this\n</user>\n";
  const cases = [
    { name: "a <user> block in the body of a path move", category: "6", body: user, reason: "user-block" },
    { name: "a <user> block in the body of a close", category: "1", body: user, ok: true },
    { name: "no moved path", category: "6", body: "see bin/app.sh and bin/removed.sh", reason: "no-rewritable-path" },
    { name: "the moved path is part of a longer path", category: "6", body: "see x/bin/old-name.sh", reason: "no-rewritable-path" },
    { name: "the reported test is not bash", category: "2", body: "tests/bin/unit.js fails", over: { evidence: { tests: ["tests/bin/unit.js"] } }, reason: "test-not-runnable" },
    { name: "the reported test skips", category: "2", world: { tests: { "tests/bin/reported.sh": "not-pass skip" } }, reason: "test-not-runnable" },
    { name: "the confidence is medium", category: "1", over: { confidence: "medium" }, reason: "confidence-medium" },
  ];
  for (const { name, category, body, over, world, ok, reason } of cases) {
    test(`verifyResult display-only: ${name}`, () => {
      expectOutcome(F.verify(category, { over, body, w: F.world(world) }), ok ? "ok" : "display-only", reason, name);
    });
  }
  test("verifyResult display-only: a <user> block in a comment of a path move", () => {
    const w = F.world();
    w.issues[7].comments = [comment("<user>\nkeep this\n</user>", DONE_AT)];
    expectOutcome(F.verify("6", { w }), "display-only", "user-block", "comment block");
  });
  test("verifyResult: a reported test that still fails is not a candidate", () => {
    const out = F.verify("2", { w: F.world({ tests: { "tests/bin/reported.sh": "not-pass" } }) });
    assert.notStrictEqual(out.outcome, "ok");
  });
}

function offMainChecks(F) {
  const file = { evidence: { files: [F.APP] } };
  const cases = [
    ...["1", "2", "3", "5", "6"].map((category) => ({ name: `category ${category}`, category, reads: true })),
    { name: "category 4 that cites a file", category: "4", over: file, reads: true },
    { name: "category 7 that cites a file", category: "7", over: file, reads: true },
    { name: "category 6 that cites an issue only", category: "6", over: { evidence: { commits: [], issues: [41] } }, reads: true },
    { name: "category 4 on issues alone", category: "4", reads: false },
    { name: "category 7 on the body alone", category: "7", reads: false },
    { name: "a commit that is not on main", category: "1", over: { evidence: { prs: [], commits: [F.sha.side] } }, reads: true },
  ];
  for (const { name, category, over, reads } of cases) {
    test(`verifyResult off main: ${name}`, () => {
      const out = F.verify(category, { over, checkout: F.offMain });
      expectOutcome(out, reads ? "display-only" : "ok", reads ? "not-current-main" : "", name);
    });
  }
}

function newEvidenceChecks(F) {
  const sweep = "## 済\n- part one\n\n## 残\n- part two\n";
  const OLD = "2026-10-01T00:00:00Z"; // before DONE_AT, the time of all evidence
  const LATE = "2026-11-03T00:00:00Z";
  const kinds = {
    "a merge": { prs: [21] }, "a closed issue": { prs: [], issues: [41] }, "a commit": { prs: [], commits: [F.sha.fix] },
  };
  const cases = [
    { name: "no earlier sweep comment", comments: [], ok: true },
    { name: "a sweep comment before the evidence", comments: [comment(sweep, OLD)], ok: true },
    { name: "a sweep comment after the evidence", comments: [comment(sweep, LATE)], ok: false },
    { name: "the last of two sweep comments counts", comments: [comment(sweep, OLD), comment(sweep, LATE)], ok: false },
    { name: "a later comment that is not a sweep comment", comments: [comment("done one part, one part remains", LATE)], ok: true },
  ];
  for (const { name, comments, ok } of cases) {
    test(`verifyResult new evidence: ${name}`, () => {
      for (const [kind, evidence] of Object.entries(kinds)) {
        const out = F.verify("5", { over: { evidence }, previousComments: comments });
        expectOutcome(out, ok ? "ok" : "failed", ok ? "" : "no-new-evidence", `${name}, ${kind}`);
      }
    });
  }
}

function levelChecks(F) {
  const records = { a: "a", b: "b", c: "c", d: "d" };
  const cases = [
    ...Object.keys(records).map((k) => ({ name: `record ${k} is empty`, over: { records: { ...records, [k]: "" } } })),
    { name: "no records", over: { records: null } },
    { name: "no evidence at all", over: { evidence: F.ev() } },
    { name: "reported as screened", over: { verification_level: "screened" } },
  ];
  for (const { name, over } of cases) {
    test(`verifyResult level: ${name}`, () => {
      const out = F.verify("1", { over });
      assert.strictEqual(out.level, "screened", `${name}: level`);
      assert.notStrictEqual(out.outcome, "ok", `${name}: only a deep result becomes a candidate`);
    });
  }
}

module.exports = {
  passingChecks, failedReasonChecks, rewrittenHistoryChecks, validVerdictChecks, requiredEvidenceChecks, operationChecks, displayOnlyChecks,
  offMainChecks, newEvidenceChecks, levelChecks,
};

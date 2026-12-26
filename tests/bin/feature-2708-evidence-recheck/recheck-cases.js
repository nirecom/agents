"use strict";
// recheck.js cases of tests/bin/feature-2708-evidence-recheck.js (#2708).
// A stored candidate is built from the real verifyResult and fingerprintIssue, so no hash formula is
// written down here. The reason words of `stale` are not in the contract and are not asserted.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { REPO, DONE_AT, api, answer, issue, comment } = require("./fixtures");

const MODULE = "bin/sweep-issues/recheck.js";
const SNAPSHOT = "bin/sweep-issues/issue-snapshot.js";
const RUN = /run-evidence-test\.sh/;
const USER = "<user>\nkeep this\n</user>";
const PARENT = 50;

// The merge target's hash comes from verifyResult's return; the contract names no function for it.
function targetHash(out) {
  const holder = [out.merge_into, out.evidence && out.evidence.merge_into].find((m) => m && m.hash);
  return holder ? holder.hash : assert.fail("verifyResult returns no merge_into.hash for a category 4 result");
}

function candidateOf(F, w, category) {
  const base = {
    schema_version: 1, number: 7, title: w.issues[7].title, state: "approved", source: "semantic", category, operation: "completed",
    confidence: "high", survey_id: "sv-1", created_at: DONE_AT, reason: "checked", comment: "",
    merge_into: null, done: [], remaining: [], owner: null, declined_at: null, execution: null, last_failure: { reason: "", count: 0 },
  };
  const fingerprintIssue = api(SNAPSHOT, "fingerprintIssue");
  if (category === "tier-1") {
    w.children = 0;
    const evidence = { ...F.ev(), paths: [], children: [{ number: 41, state: "CLOSED" }] };
    // A tier-1 candidate has no verification_level key at all.
    return { ...base, source: "tier-1", survey_id: null, evidence, fingerprint: fingerprintIssue(w.issues[7]) };
  }
  const { evidence, body, ...result } = F.resultOf(category);
  const out = F.verify(category, { w });
  assert.strictEqual(out.outcome, "ok", `the base result of category ${category} passes (reason: ${out.reason})`);
  const merge = result.merge_into ? { ...result.merge_into, hash: targetHash(out) } : null;
  return {
    ...base, verification_level: "deep", operation: result.operation, done: result.done, remaining: result.remaining, merge_into: merge,
    evidence: out.evidence, fingerprint: fingerprintIssue(w.issues[7]),
  };
}

// recheck(category, {before, after}) stores a candidate, applies `after` to the world, then rechecks.
function recheck(F, category, { before, after, change, phase = "present", checkout = F.onMain } = {}) {
  api(MODULE, "recheckCandidate");
  const w = F.world();
  if (before) before(w);
  let candidate = candidateOf(F, w, category);
  if (change) candidate = change(candidate) || candidate;
  if (after) after(w);
  const exclusions = api("bin/sweep-issues/exclusions.js", "loadExclusions")({ repo: REPO, repoRoot: F.dir }, w.io);
  assert.strictEqual(exclusions.ok, true, "the exclusion lists load");
  w.calls.length = 0;
  const out = api(MODULE, "recheckCandidate")(candidate, { repo: REPO, repoRoot: F.dir, phase, checkout, exclusions }, w.io);
  assert.deepStrictEqual(w.writes, [], "a recheck writes nothing");
  return { out, w };
}

// The control of every "nothing is written" assertion.
function stubChecks(F) {
  test("the stubs refuse and record a write", () => {
    const w = F.world();
    const writes = [
      ["gh", "issue", "close", "7"], ["gh", "issue", "edit", "7", "--body-file", "x"], ["gh", "api", "-X", "PATCH", "repos/octo/demo/issues/7"],
      ["git", "commit", "-m", "x"], ["bash", "bin/github-issues/issue-close-finalize.sh", "7"],
    ];
    for (const [cmd, ...args] of writes) {
      const full = cmd === "git" ? ["-C", F.dir, ...args] : args;
      assert.notStrictEqual(w.io.run(cmd, full).status, 0, `${cmd} ${args.join(" ")} is refused`);
    }
    assert.deepStrictEqual(w.writes, writes, "every write is recorded");
  });
}

function passingChecks(F) {
  for (const name of ["tier-1", "1", "2", "3", "4", "5", "6", "7"]) {
    test(`recheckCandidate: an unchanged candidate of category ${name} is ok in both phases`, () => {
      for (const phase of ["present", "execute"]) {
        const { out } = recheck(F, name, { phase });
        assert.strictEqual(out.result, "ok", `category ${name}, ${phase} (reason: ${out.reason})`);
      }
    });
  }
  test("recheckCandidate: a path move returns the rewritten text and the paths that stay", () => {
    const { out } = recheck(F, "6");
    assert.ok(out.post.body.includes("see bin/new-name.sh here"), "the new path is in the body");
    assert.deepStrictEqual(out.post.remaining, [], "no path stays");
  });
  test("recheckCandidate: a close returns the comment to post", () => {
    assert.match(recheck(F, "1").out.post.comment, /\S/);
  });
}

function testRunChecks(F) {
  const reported = (result) => (w) => { w.tests["tests/bin/reported.sh"] = result; };
  const cases = [
    { name: "present does not run it", phase: "present", runs: 0, result: "ok" },
    { name: "execute runs it once", phase: "execute", runs: 1, result: "ok" },
    { name: "present does not notice a failing test", phase: "present", after: reported("not-pass"), runs: 0, result: "ok" },
    { name: "the test fails now", phase: "execute", after: reported("not-pass"), runs: 1, result: "stale" },
    { name: "the test skips now", phase: "execute", after: reported("not-pass skip"), runs: 1, result: "stale" },
    { name: "the test is refused now", phase: "execute", after: reported("refused"), runs: 1, result: "stale" },
    { name: "the test times out", phase: "execute", after: reported("timeout"), runs: 1, result: "stale" },
    { name: "off main it is not run", phase: "execute", checkout: F.offMain, runs: 0, result: "not-current-main" },
  ];
  for (const { name, phase, after, checkout, runs, result } of cases) {
    test(`recheckCandidate runs the reported test: ${name}`, () => {
      const { out, w } = recheck(F, "2", { phase, after, checkout });
      assert.strictEqual(out.result, result, `${name}: result (reason: ${out.reason})`);
      assert.strictEqual(w.ran(RUN), runs, `${name}: runs`);
    });
  }
}

function offMainChecks(F) {
  const cite = (c) => ({ ...c, evidence: { ...c.evidence, files: [{ ...F.APP, hash: "h" }] } });
  const cases = [
    ...["1", "2", "3", "5", "6"].map((category) => ({ name: `category ${category}`, category, reads: true })),
    { name: "category 4 that cites a file", category: "4", change: cite, reads: true },
    { name: "category 7 that cites a file", category: "7", change: cite, reads: true },
    { name: "category 4 on issues alone", category: "4", reads: false },
    { name: "category 7 on the body alone", category: "7", reads: false },
    { name: "tier-1", category: "tier-1", reads: false },
  ];
  for (const { name, category, change, reads } of cases) {
    test(`recheckCandidate off main: ${name}`, () => {
      const { out } = recheck(F, category, { change, checkout: F.offMain, phase: "execute" });
      assert.strictEqual(out.result, reads ? "not-current-main" : "ok", `${name}: result (reason: ${out.reason})`);
      const candidate = candidateOf(F, F.world(), category);
      assert.strictEqual(api(MODULE, "readsCheckout")(change ? change(candidate) : candidate), reads, `${name}: readsCheckout`);
    });
  }
}

function staleChecks(F) {
  const self = (over) => (w) => { Object.assign(w.issues[7], over); };
  const target = (over) => (w) => { Object.assign(w.issues[42], over); };
  const openPr = { number: 301, title: "fix(#7): x", body: "", headRefName: "topic", closingIssuesReferences: [] };
  const cases = [
    { name: "the title changed", category: "1", after: self({ title: "another title" }) },
    { name: "the body changed", category: "1", after: self({ body: "it is broken again" }) },
    { name: "a comment was added", category: "1", after: self({ comments: [comment("still happens", DONE_AT)] }) },
    { name: "a label was added", category: "1", after: self({ labels: ["bug"] }) },
    { name: "the issue was closed", category: "1", after: self({ state: "CLOSED", closedAt: DONE_AT }) },
    { name: "the PR is no longer merged", category: "1", after: (w) => { w.prs[21] = { ...w.prs[22], number: 21 }; } },
    { name: "the merge target was closed", category: "4", after: target({ state: "CLOSED", closedAt: DONE_AT }) },
    { name: "the title of the merge target changed", category: "4", after: target({ title: "another title" }) },
    { name: "the body of the merge target changed", category: "4", after: target({ body: "narrower scope" }) },
    { name: "a child is open", category: "1", after: (w) => { w.children = 1; } },
    { name: "the child check fails", category: "1", after: (w) => { w.children = 3; } },
    { name: "all children are closed", category: "1", after: (w) => { w.children = 0; }, result: "ok" },
    { name: "tier-1 lost its children", category: "tier-1", after: (w) => { w.children = 2; } },
    { name: "tier-1 has an open child", category: "tier-1", after: (w) => { w.children = 1; } },
    { name: "tier-1 child check fails", category: "tier-1", after: (w) => { w.children = 3; } },
    { name: "an open PR names the issue", category: "1", after: (w) => { w.openPrs = [openPr]; } },
    { name: "an open PR names a tier-1 issue", category: "tier-1", after: (w) => { w.openPrs = [openPr]; } },
    { name: "another session works on it", category: "1", after: (w) => { w.wip = answer(0, "other\n"); } },
    { name: "the WIP check fails", category: "1", after: (w) => { w.wip = answer(1); } },
    { name: "without a board the WIP is not checked", category: "1", after: (w) => { w.board = false; w.wip = answer(1); }, result: "ok" },
    { name: "the issue cannot be read", category: "7", after: (w) => { w.fail["issue:7"] = true; } },
    { name: "the PR cannot be read", category: "1", after: (w) => { w.fail["pr:21"] = true; } },
    { name: "the merge target cannot be read", category: "4", after: (w) => { w.fail["issue:42"] = true; } },
  ];
  // Without this, the check of the cited issues hides a missing check of the merge target.
  const targetOnly = (c) => (c.category === "4" ? { ...c, evidence: { ...c.evidence, issues: [] } } : c);
  // PR 61: GitHub names a lost oid, main has the commit under another sha.
  const lostOid = (c) => ({ ...c, evidence: { ...c.evidence, prs: [{ ...c.evidence.prs[0], number: 61 }] } });
  cases.push(
    { name: "the merge target is unchanged", category: "4", result: "ok" },
    { name: "the oid of the PR is lost, its commit is on main", category: "1", change: lostOid, result: "ok" },
    { name: "the oid of the PR is lost and its commit left main", category: "1", change: lostOid, after: (w) => { w.fail["pr-log"] = "empty"; } },
  );
  for (const { name, category, after, change = targetOnly, result = "stale" } of cases) {
    test(`recheckCandidate stale: ${name}`, () => {
      const { out } = recheck(F, category, { after, change });
      assert.strictEqual(out.result, result, `${name}: result (reason: ${out.reason})`);
    });
  }
  test("recheckCandidate stale: a cited issue was opened again or cannot be read", () => {
    const cite = (c) => ({ ...c, evidence: { ...c.evidence, issues: [{ number: 41, state: "CLOSED", at: DONE_AT }] } });
    const same = recheck(F, "1", { change: cite }).out;
    assert.strictEqual(same.result, "ok", `still closed (reason: ${same.reason})`);
    const reopened = recheck(F, "1", { change: cite, after: (w) => { w.issues[41] = issue(41); } }).out;
    assert.strictEqual(reopened.result, "stale", "opened again");
    const unread = recheck(F, "1", { change: cite, after: (w) => { w.fail["issue:41"] = true; } }).out;
    assert.strictEqual(unread.result, "stale", "cannot be read");
  });
  test("recheckCandidate stale: the recorded move target or state is not today's", () => {
    for (const [name, over] of Object.entries({ target: { target: "bin/app.sh" }, state: { state: "gone", target: null } })) {
      const change = (c) => ({ ...c, evidence: { ...c.evidence, paths: [{ ...c.evidence.paths[0], ...over }] } });
      assert.strictEqual(recheck(F, "6", { change }).out.result, "stale", name);
    }
  });
  test("recheckCandidate stale: the content of a cited file or test changed", () => {
    for (const [name, category, rel] of [["file", "1", "bin/app.sh"], ["test", "2", "tests/bin/reported.sh"]]) {
      const file = path.join(F.dir, rel);
      const before = fs.readFileSync(file);
      try {
        const { out } = recheck(F, category, { after: () => fs.appendFileSync(file, "# more\n") });
        assert.strictEqual(out.result, "stale", name);
      } finally {
        fs.writeFileSync(file, before);
      }
    }
  });
}

function displayOnlyChecks(F) {
  const refuse = (w) => { w.guard = 1; };
  const cases = [
    { name: "medium confidence", category: "1", change: (c) => ({ ...c, confidence: "medium" }), result: "display-only", reason: "confidence-medium" },
    { name: "the guard refuses the comment", category: "1", after: refuse, result: "display-only", reason: "guard-refused" },
    { name: "the guard refuses the rewritten body", category: "6", after: refuse, result: "display-only", reason: "guard-refused" },
    { name: "a <user> block in an issue to close", category: "1", before: (w) => { w.issues[7].comments = [comment(USER, DONE_AT)]; }, result: "ok" },
  ];
  for (const { name, category, before, after, change, result, reason } of cases) {
    test(`recheckCandidate display-only: ${name}`, () => {
      const { out, w } = recheck(F, category, { before, after, change });
      assert.strictEqual(out.result, result, `${name}: result (reason: ${out.reason})`);
      if (reason) assert.strictEqual(out.reason, reason, `${name}: reason`);
      if (!change) assert.ok(w.ran(/guard_post|close-actions|user-block-guard|scan-outbound/) > 0, `${name}: the guard is asked`);
    });
  }
  test("recheckCandidate display-only: a <user> block in an issue whose paths move", () => {
    let blocked;
    const { out } = recheck(F, "6", {
      after: (w) => {
        w.issues[7].comments = [comment(USER, DONE_AT)];
        blocked.fingerprint = api(SNAPSHOT, "fingerprintIssue")(w.issues[7]);
      },
      change: (c) => { blocked = c; },
    });
    assert.deepStrictEqual([out.result, out.reason], ["display-only", "user-block"]);
  });
}

function parentChecks(F) {
  const parent = (over) => (w) => { w.issues[7].parent = PARENT; w.issues[PARENT] = issue(PARENT, { body: "- [ ] #7", ...over }); };
  const cases = [
    { name: "no parent", before: undefined, want: { parent: null, update: false, reason: "none" } },
    { name: "a parent to update", before: parent(), want: { parent: PARENT, update: true, reason: "" } },
    { name: "a meta parent", before: parent({ labels: ["meta"] }), want: { parent: PARENT, update: false, reason: "meta" } },
    { name: "a <user> block in the parent's body", before: parent({ body: `- [ ] #7\n${USER}` }), want: { parent: PARENT, update: false, reason: "user-block" } },
    { name: "a <user> block in a comment of the parent", before: parent({ comments: [comment(USER, DONE_AT)] }), want: { parent: PARENT, update: false, reason: "user-block" } },
  ];
  for (const { name, before, want } of cases) {
    test(`recheckCandidate parent: ${name}`, () => {
      const { out } = recheck(F, "1", { before });
      assert.strictEqual(out.result, "ok", `${name}: the child can still be closed (reason: ${out.reason})`);
      const { parent: number, update, reason } = out.parent;
      assert.deepStrictEqual({ parent: number, update, reason }, want, `${name}: parent`);
    });
  }
  test("recheckCandidate parent: a failed lookup is not read as no parent", () => {
    const { out } = recheck(F, "1", { before: parent(), after: (w) => { w.fail.graphql = true; } });
    assert.notStrictEqual(out.result, "ok", "a failed lookup does not pass");
    assert.ok(!out.parent || (out.parent.update === false && out.parent.reason === "fetch-failed"), "the parent row says fetch-failed");
  });
  test("recheckCandidate parent: an edit of the parent's body alone does not make it stale", () => {
    const { out } = recheck(F, "1", { before: parent(), after: (w) => { w.issues[PARENT].body += "\n- [ ] #8"; } });
    assert.strictEqual(out.result, "ok", `reason: ${out.reason}`);
  });
}

module.exports = { stubChecks, passingChecks, testRunChecks, offMainChecks, staleChecks, displayOnlyChecks, parentChecks, recheck };

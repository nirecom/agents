"use strict";
// Tests: bin/workflow/lib/release-part/end.js, skills/session-close/scripts/session-close-driver.js, skills/session-close/scripts/session-close-driver/release-part-settle.js
// Tags: feature-2581, release-part, end, session-close, scope:issue-specific, TL2, pwsh-not-required
// #2581: ending a split early, and what /session-close then does with the issue.
// TL3 gap (what this test does NOT catch): the printed comment, close and history commands against a real forge.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const { S, releaseWorld, handsOff } = require("../skills/feature-3331-drivers-release/world");
const { workerDispatches } = require("../skills/feature-3331-drivers-release/dispatch");
const P = require("../lib/release-part-fixture");

const { F, io } = P;
const TWO = P.PARTS.slice(0, 2);
const [C] = releaseWorld("session-close");
const { W } = C;
after(W.cleanup);

// prs(state): the forge answers every question about the PR of a branch with this state; null is a failing forge.
function prs(state) {
  const none = { match: "pr view", stderr: "no pull requests found for branch", exit: 1 };
  const one = { state, number: 102, url: "https://github.com/example/widget/pull/102", body: "", headRefOid: P.sha("f") };
  const rules = state === null ? [] : [
    { match: "pr view.*-q \\.state", ...(state === "NONE" ? none : { stdout: state }) },
    state === "NONE" ? none : { match: "pr view", stdout: one },
    { match: "pr list", stdout: state === "NONE" ? [] : [one] },
  ];
  W.gh.setSpec({ rules, fallback: { stderr: "fixture gh failure", exit: 1 } });
}

// begun(sid, n, {keep}): part n has its worktree; without `keep` the directory is gone and the branch is left.
function begun(sid, main, n, { keep = true } = {}) {
  const wt = F.addWorktree(main, path.join(W.tmp, sid, `wt${n}`), `feature/fixture-${n}`);
  P.settle(sid, ["branching_complete"]);
  F.enterWorktree(sid, wt);
  io().recordSessionWorktree(sid, wt);
  if (!keep) F.git(["-C", main, "worktree", "remove", wt]);
}
// Each row of the table "which total does an early end leave".
const ROWS = {
  worktree: (sid, main) => { P.nextPart(sid, 1); begun(sid, main, 2); prs("NONE"); },
  openPr: (sid, main) => { P.nextPart(sid, 1); begun(sid, main, 2, { keep: false }); P.settle(sid, P.PART_STEPS().slice(0, -3)); prs("OPEN"); },
  merged: (sid) => { P.release(sid, 1); prs("NONE"); },
  notStarted: (sid) => { P.nextPart(sid, 1); prs("NONE"); },
  nothingReleased: () => prs("NONE"),
};
function at(row, sid, { parts = TWO } = {}) {
  const main = F.makeRepo(path.join(W.tmp, sid, "main"));
  F.git(["-C", main, "remote", "add", "origin", "https://github.com/example/widget.git"]);
  F.git(["-C", main, "update-ref", "refs/remotes/origin/main", "HEAD"]);
  P.session(sid, { step: "branching_complete", cwd: main, parts });
  ROWS[row](sid, main);
  return { sid, main };
}
const env = () => ({ ...process.env, ...W.gh.env, AGENTS_MAIN_ROOT: F.ROOT });
const end = (w, ...args) => P.cli(["end", "--session", w.sid, ...args], { cwd: w.main, env: env() });
const ok = (r) => { assert.strictEqual(r.rc, 0, r.show); return r; };
const refused = (w, r) => {
  assert.ok(r.rc !== 0 && r.rc !== null && r.err.trim(), r.show);
  assert.deepStrictEqual(P.eventsOf(w.sid, "release_parts_ended"), [], "nothing is recorded");
};
const endedAs = (sid) => { const e = P.eventsOf(sid, "release_parts_ended").pop(); return e && [e.total, e.close, e.followup || null]; };
const nextStep = (w) => F.runNode([F.rel("bin/workflow/next-step"), "--session", w.sid], { cwd: w.main, env: { ...env(), CLAUDE_PROJECT_DIR: w.main, CLAUDE_CODE_SESSION_ID: w.sid } });
const unreleased = (sid) => F.need(P.M.parts, "hasUnreleasedParts")(io().readState(sid));

caseBegin("total-follows-the-worktree-the-pr-and-the-steps", "bin/workflow/lib/release-part/end.js");
test("total-follows-the-worktree-the-pr-and-the-steps", () => {
  for (const [row, total] of [["worktree", 2], ["openPr", 2], ["merged", 1], ["notStarted", 1], ["nothingReleased", 0]]) {
    const w = at(row, `end-${row}`, { parts: [...TWO, P.part(3, "extra", ["d.txt"])] });
    const r = ok(end(w, "--close"));
    assert.deepStrictEqual([endedAs(w.sid), P.kv(r.out, "TOTAL")], [[total, true, null], String(total)], row);
    const skipped = P.PART_STEPS().filter((s) => P.statusOf(w.sid, s) === "skipped");
    assert.deepStrictEqual(skipped, row === "notStarted" ? P.PART_STEPS() : [], row);
    assert.strictEqual(unreleased(w.sid), ["worktree", "openPr"].includes(row), row);
  }
});
caseEnd();

caseBegin("ending-before-the-next-part-starts-leads-to-the-report", "bin/workflow/lib/release-part/end.js");
test("ending-before-the-next-part-starts-leads-to-the-report", () => {
  const w = at("notStarted", "end-report");
  const file = path.join(P.controlDir(w.sid), "final-report-env.json");
  assert.ok(!fs.existsSync(file), "fixture: the boundary left no env");
  ok(end(w, "--close"));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, "utf8")), P.envOf(1));
  const { steps } = io().readState(w.sid);
  for (const s of P.PART_STEPS()) assert.ok(steps[s].skip_reason, `${s} says why it was skipped`);
  const r = nextStep(w);
  assert.match(r.out, /pre_final_report_gate/, r.out + r.err);
  const { unfinishedBeforeFinalReport } = require(F.rel("hooks/workflow-state/record-step-verdict/release-steps.js"));
  assert.strictEqual(unfinishedBeforeFinalReport(w.sid, { repoDir: w.main }), null);
});
caseEnd();

caseBegin("every-row-reaches-the-end-of-the-workflow", "bin/workflow/lib/release-part/end.js");
test("every-row-reaches-the-end-of-the-workflow", () => {
  for (const row of Object.keys(ROWS)) {
    const w = at(row, `end-done-${row}`);
    ok(end(w, "--close"));
    const left = P.PART_STEPS().filter((s) => !["complete", "skipped"].includes(P.statusOf(w.sid, s)));
    P.settle(w.sid, left);
    assert.strictEqual(unreleased(w.sid), false, row);
    const gate = nextStep(w);
    assert.match(gate.out, /pre_final_report_gate/, `${row}\n${gate.out}${gate.err}`);
    P.settle(w.sid, ["pre_final_report_gate", "final_report"]);
    const last = nextStep(w);
    assert.match(last.out, /^ACTION=done$/m, `${row}\n${last.out}${last.err}`);
  }
});
caseEnd();

caseBegin("a-stopped-end-converges", "bin/workflow/lib/release-part/end.js");
test("a-stopped-end-converges", () => {
  // Stopped after the env was written and before the batch.
  const half = at("notStarted", "end-half");
  P.control(half.sid, "final-report-env.json", P.envOf(1));
  ok(end(half, "--close"));
  assert.deepStrictEqual(endedAs(half.sid), [1, true, null]);
  // Each row run twice keeps its total: a shrunk total is not shrunk again.
  for (const row of Object.keys(ROWS)) {
    const w = at(row, `end-again-${row}`);
    ok(end(w, "--close"));
    const want = endedAs(w.sid);
    const steps = JSON.stringify(P.PART_STEPS().map((s) => P.statusOf(w.sid, s)));
    end(w, "--close");
    assert.deepStrictEqual([endedAs(w.sid), JSON.stringify(P.PART_STEPS().map((s) => P.statusOf(w.sid, s)))], [want, steps], row);
  }
});
caseEnd();

caseBegin("an-old-side-left-behind-needs-a-follow-up-issue", "bin/workflow/lib/release-part/end.js");
test("an-old-side-left-behind-needs-a-follow-up-issue", () => {
  const w = at("notStarted", "end-removal", { parts: P.PARTS });
  const r = end(w, "--close");
  refused(w, r);
  assert.match(r.err, /--followup/);
  const done = ok(end(w, "--close", "--followup", "99"));
  assert.deepStrictEqual(endedAs(w.sid), [1, true, 99]);
  assert.match(done.out, /#99\b/);
  // The removal is in the part that is still released, so nothing is left behind.
  const inside = at("worktree", "end-inside", { parts: [P.PARTS[0], P.part(2, "removal", ["c.txt"], true)] });
  ok(end(inside, "--keep-open"));
  assert.deepStrictEqual(endedAs(inside.sid), [2, false, null]);
});
caseEnd();

caseBegin("end-refuses-what-it-cannot-decide", "bin/workflow/lib/release-part/end.js");
test("end-refuses-what-it-cannot-decide", () => {
  const w = at("notStarted", "end-usage");
  for (const args of [[], ["--close", "--keep-open"], ["--close", "--followup", "x"], ["--close", "--followup", "0"], ["--close", "--followup"], ["--bogus"]]) {
    const r = end(w, ...args);
    refused(w, r);
    assert.strictEqual(r.rc, 2, `${args.join(" ")}\n${r.show}`);
  }
  const plain = { sid: P.session("end-plain", { step: "branching_complete", cwd: w.main }), main: w.main };
  refused(plain, end(plain, "--close"));
  // No worktree, a branch, and a forge that does not say whether its PR is open.
  const dark = at("openPr", "end-dark");
  prs(null);
  refused(dark, end(dark, "--close"));
});
caseEnd();

caseBegin("set-aside-branches-are-named-and-kept", "bin/workflow/lib/release-part/end.js");
test("set-aside-branches-are-named-and-kept", () => {
  const w = at("notStarted", "end-rest");
  const names = ["feature/fixture-rest-1", "feature/fixture-rest-2"];
  for (const [i, b] of names.entries()) {
    F.git(["-C", w.main, "branch", b]);
    P.append(w.sid, P.setAside(1, i + 1, "saved"), P.setAside(1, i + 1, "done"));
  }
  const r = ok(end(w, "--close"));
  for (const b of names) {
    assert.ok(r.out.includes(b), r.show);
    F.git(["-C", w.main, "rev-parse", "--verify", `refs/heads/${b}`]);
  }
});
caseEnd();

// --- /session-close ---
const { main } = C.checkout();
const D = workerDispatches(C);
const issue = ({ state = "OPEN", comments = [] } = {}) => W.gh.setSpec({
  rules: [
    { match: "--json state .*(?:--jq|-q) '?\\.state", stdout: state },
    { match: "issue view \\d+.*--json comments.*--jq", stdout: comments.join("\n") },
    { match: "issue view", stdout: { state, comments: comments.map((body) => ({ body })), body: "", title: "fixture" } },
    { match: "/comments", stdout: comments.map((body) => ({ body })) },
    { match: "pr view", stdout: { state: "MERGED", number: 102, body: "Refs #12", closingIssuesReferences: [] } },
  ],
  fallback: { stderr: "fixture gh failure", exit: 1 },
});
const START = { cwd: main };
// closing(o): two released parts, then the decision `end`; the driver starts its first step.
function closing({ issues = ["#12"], end: decision = P.ended(2), forge = {}, parts = P.PARTS, cli = { [S.phase1]: 1 } } = {}) {
  C.cli(cli);
  issue(forge);
  const sid = W.session("pre_final_report_gate");
  C.intent(sid, issues);
  const notes = path.join(W.tmp, "notes backup", sid, "WORKTREE_NOTES.md");
  fs.mkdirSync(path.dirname(notes), { recursive: true });
  fs.writeFileSync(notes, "# Notes\n\n## History Notes\n\nnotes of part 2\n");
  const last = P.envOf(2, { NOTES_BACKUP_PATH: notes });
  C.control(sid, "final-report-env.json", last);
  if (parts) {
    P.append(sid, P.declared(parts), P.delivered(1));
    P.boundary(sid);
    P.settle(sid, P.PART_STEPS());
    P.append(sid, P.delivered(2, { env: last }), ...(decision ? [decision] : []));
  }
  return { sid, r: C.at("start", sid, START) };
}
const closes =(r) => C.commands(r).filter((c) => c.includes("close-completed.sh")).map((c) => c.replace(/^\S+ /, ""));
const finalizes = (r) => handsOff(r, "/issue-close-finalize", "--from-session");
const bare = (refs) => String(refs).replace(/#/g, "");

caseBegin("session-close-stops-while-a-part-is-left", "skills/session-close/scripts/session-close-driver.js");
test("session-close-stops-while-a-part-is-left", () => {
  const { r } = closing({ end: null });
  assert.strictEqual(r.code, 0, r.show);
  assert.strictEqual(r.kv.ACTION, "stop", r.show);
  for (const c of [/release-part end/, /next-step/]) assert.match(r.out, c);
  assert.ok(!finalizes(r), r.show);
});
caseEnd();

caseBegin("settle-closes-with-one-history-entry-per-issue", "skills/session-close/scripts/session-close-driver/release-part-settle.js");
test("settle-closes-with-one-history-entry-per-issue", () => {
  const { r } = closing({ issues: ["#12", "#13"] });
  const docs = D.dispatched(r).filter((d) => d.worker === "doc-append").map((d) => d.payload);
  assert.deepStrictEqual(docs.map((p) => [bare(p.issue), bare(p.all_issues), p.pr_number, p.merge_commit]),
    [["12", "12,13", "102", P.sha(2)], ["13", "12,13", "102", P.sha(2)]], r.show);
  for (const p of docs) assert.strictEqual(p.prior_prs, `101:${P.sha(1)}`);
  assert.deepStrictEqual(closes(r).map((c) => c.split(" ").pop()), ["12", "13"], r.show);
  assert.ok(finalizes(r), r.show);
  assert.ok(r.out.lastIndexOf("close-completed.sh") < r.out.indexOf("/issue-close-finalize"), "the issues are closed first");
});
caseEnd();

caseBegin("settle-closes-a-staged-issue-whose-pr-only-refers-to-it", "skills/session-close/scripts/session-close-driver/release-part-settle.js");
test("settle-closes-a-staged-issue-whose-pr-only-refers-to-it", () => {
  const { r } = closing({ cli: { [S.phase1]: 0 } });
  assert.deepStrictEqual(closes(r).map((c) => c.split(" ").pop()), ["12"], r.show);
  assert.ok(finalizes(r), r.show);
  assert.ok(r.out.lastIndexOf("close-completed.sh") < r.out.indexOf("/issue-close-finalize"), "the issue is closed first");
});
caseEnd();

caseBegin("settle-prints-only-what-is-missing", "skills/session-close/scripts/session-close-driver/release-part-settle.js");
test("settle-prints-only-what-is-missing", () => {
  const { r } = closing({ forge: { state: "CLOSED" } });
  assert.deepStrictEqual(closes(r), [], r.show);
  assert.ok(finalizes(r), r.show);
  // No parts, and a split that was cancelled before any release: what /session-close printed before.
  for (const o of [{ parts: null }, { end: P.ended(0) }]) {
    const plain = closing(o).r;
    assert.ok(finalizes(plain), plain.show);
    assert.doesNotMatch(plain.out, /close-completed|issue comment|doc-append/, plain.show);
  }
});
caseEnd();

// comment(r) -> the body of the one printed `gh issue comment`, from its argument or its file.
function comment(r) {
  const [argv, ...more] = W.argvOf(r.runs, C.root).filter((a) => a.includes("issue") && a.includes("comment"));
  assert.ok(argv && more.length === 0, `not one comment\n${r.show}`);
  const value = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const file = value("--body-file") || value("-F");
  return file ? fs.readFileSync(file, "utf8") : value("--body") || value("-b");
}

caseBegin("settle-keeps-the-issue-open-with-one-comment", "skills/session-close/scripts/session-close-driver/release-part-settle.js");
test("settle-keeps-the-issue-open-with-one-comment", () => {
  const { sid, r } = closing({ end: P.ended(2, false, 99) });
  const body = comment(r);
  for (const text of ["/pull/101", "/pull/102", "notes of part 1", "notes of part 2", "#99"]) assert.ok(body.includes(text), `${text}\n${body}`);
  const check = (x) => {
    assert.ok(!finalizes(x), x.show);
    assert.deepStrictEqual(closes(x), [], x.show);
    assert.ok(C.commands(x).some((c) => c.includes("bin/issue-close-write-outcome.js")), x.show);
  };
  check(r);
  issue({ comments: [body] });
  const second = C.at("start", sid, START);
  check(second);
  assert.doesNotMatch(second.runs.join("\n"), /issue comment/, "the same comment is not added twice");
  // The comment of another session is not this one's.
  const other = closing({ end: P.ended(2, false), forge: { comments: [body] } });
  assert.ok(comment(other.r).includes("/pull/101"));
});
caseEnd();

caseBegin("settle-does-not-guess-an-unreadable-issue", "skills/session-close/scripts/session-close-driver/release-part-settle.js");
test("settle-does-not-guess-an-unreadable-issue", () => {
  for (const decision of [P.ended(2), P.ended(2, false)]) {
    const { sid } = closing({ end: decision });
    W.gh.setSpec({ rules: [], fallback: { stderr: "fixture gh failure", exit: 1 } });
    const r = C.at("start", sid, START);
    assert.ok(["stop", "blocked"].includes(r.kv.ACTION) && r.kv.REASON, r.show);
    assert.deepStrictEqual(C.commands(r).filter((c) => /close-completed|issue comment/.test(c)), [], r.show);
  }
});
caseEnd();

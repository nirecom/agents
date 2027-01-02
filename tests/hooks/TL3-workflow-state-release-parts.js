"use strict";
// Tests: hooks/workflow-state/release-parts.js, hooks/workflow-state/release-parts/boundary.js, bin/workflow/release-part, bin/workflow/next-step, bin/render-final-report.js
// Tags: TL3, run-e2e, release-part, workflow-state, cycle-boundary, set-aside, scope:common, pwsh-not-required
// One issue released as three PRs in one session, from the approved plan to the final report, with the real
// commands and a real repo and origin. The work of all parts is written at once and carried forward by set-aside.
// TL3 gap (what this test does NOT catch):
// - a real forge: PRs are squash merges pushed to a local origin, and gh is a stub;
// - a model following the skills: the steps a skill completes are settled by the fixture.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate, tl3Enabled } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const { makeStubGh } = require("../lib/gh-scripted-stub");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F, io } = P;
const V = require("../lib/verbatim-display-fixture");
const SB = F.makeBase("tl3rp-");
for (const d of ["gh", "transcripts"]) fs.mkdirSync(path.join(SB, d));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SB, "transcripts");
const gh = makeStubGh(path.join(SB, "gh"), {
  rules: [
    { match: "pr list", stdout: [] },
    { match: "issue view .*(?:--jq|-q) ", stdout: "OPEN" },
    { match: "issue view ", stdout: { state: "OPEN", number: 12, comments: [] } },
  ],
  fallback: { stderr: "fixture gh failure", exit: 1 },
});
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const SID = "tl3-three-parts";
const main = path.join(SB, "main");
const git = (dir, ...args) => F.git(["-C", dir, ...args]).trim();
const env = () => ({ ...process.env, ...gh.env, AGENTS_MAIN_ROOT: F.ROOT, CLAUDE_PROJECT_DIR: main });
const files = (dir) => ["a.txt", "b.txt", "c.txt"].filter((f) => fs.existsSync(path.join(dir, f)));
function part(cwd, ...args) {
  const r = P.cli([args[0], "--session", SID, ...args.slice(1)], { cwd, env: env() });
  assert.strictEqual(r.rc, 0, `${args.join(" ")}\n${r.show}`);
  return r;
}
// Asked by the session itself: another session may not ask once the recorded worktree is gone.
function nextStep() {
  const r = F.runNode([F.rel("bin/workflow/next-step"), "--session", SID], { cwd: main, env: { ...env(), CLAUDE_CODE_SESSION_ID: SID } });
  assert.doesNotMatch(r.out, /^ACTION=(?:abort|blocked)/m, r.err);
  return r.out;
}
const reasons = () => P.eventsOf(SID, "cycle_boundary").map((e) => e.reason);

function prepare() {
  const origin = path.join(SB, "origin.git");
  F.makeRepo(main);
  F.git(["init", "-q", "--bare", "-b", "main", origin], SB);
  git(main, "branch", "-M", "main");
  git(main, "remote", "add", "origin", origin);
  for (const f of ["a.txt", "c.txt"]) fs.writeFileSync(path.join(main, f), "old\n");
  git(main, "add", ".");
  git(main, "commit", "-q", "--no-verify", "-m", "base");
  git(main, "push", "-q", "-u", "origin", "main");
  P.session(SID, { step: "detail", cwd: main });
  fs.writeFileSync(P.planFile(SID, "intent"), "# Intent\n\n## Issues\n\n- #12: fixture\n");
  P.approveDetail(SID, P.planText());
}

// start(n): the worktree of part n, with what the part before it set aside.
function start(n) {
  const branch = P.envOf(n).BRANCH;
  const wt = F.addWorktree(main, path.join(SB, `wt${n}`), branch);
  F.enterWorktree(SID, wt);
  io().recordSessionWorktree(SID, wt);
  P.settle(SID, ["branching_complete"]);
  const saved = P.eventsOf(SID, "release_part_set_aside").filter((e) => e.part === n - 1 && e.status === "done");
  for (const e of saved) git(wt, "cherry-pick", "--no-commit", e.commit);
  return { n, wt, branch };
}

// release(w): the part becomes one commit on main; its worktree goes after the record is made.
function release(w) {
  git(w.wt, "add", "-A");
  git(w.wt, "commit", "-q", "--no-verify", "-m", `part ${w.n}`);
  git(w.wt, "push", "-q", "origin", w.branch);
  git(main, "merge", "-q", "--squash", w.branch);
  git(main, "commit", "-q", "--no-verify", "-m", `part ${w.n} (#${100 + w.n})`);
  git(main, "push", "-q", "origin", "main");
  const steps = P.PART_STEPS();
  P.settle(SID, steps.slice(1, steps.indexOf("cleanup")));
  const notes = path.join(SB, `notes-${w.n}.md`);
  fs.writeFileSync(notes, `# Notes\n\n## History Notes\n\n- part ${w.n} is out\n\n## Changelog Notes\n\n(none)\n`);
  P.control(SID, "final-report-env.json", P.envOf(w.n, { WORKTREE_PATH: w.wt.replace(/\\/g, "/"), NOTES_BACKUP_PATH: notes.replace(/\\/g, "/"), MERGE_SHA: git(main, "rev-parse", "HEAD") }));
  part(w.wt, "deliver");
  git(main, "worktree", "remove", "--force", w.wt);
  P.settle(SID, ["cleanup"]);
  return git(main, "show", "--format=", "--name-status", "--no-renames", "HEAD").split("\n");
}

caseBegin("three-release-parts-end-to-end", "bin/workflow/release-part");
test("three-release-parts-end-to-end", { skip: !tl3Enabled() }, () => {
  prepare();
  assert.deepStrictEqual(P.eventsOf(SID, "release_parts_declared").map((e) => e.parts.length), [3]);

  // Part 1: the whole work is there, and only its own file stays.
  let w = start(1);
  assert.match(nextStep(), /\b1\/3\b/);
  fs.writeFileSync(path.join(w.wt, "a.txt"), "new\n");
  fs.writeFileSync(path.join(w.wt, "b.txt"), "new\n");
  fs.rmSync(path.join(w.wt, "c.txt"));
  part(w.wt, "split", "--set-aside");
  assert.deepStrictEqual(files(w.wt), ["a.txt", "c.txt"]);
  assert.deepStrictEqual(release(w), ["M\ta.txt"]);

  // Part 2: takes its file out of the rest and sets the removal aside again.
  assert.match(nextStep(), /\b2\/3\b/);
  assert.deepStrictEqual(reasons(), ["release-part"]);
  for (const s of P.PART_STEPS()) assert.strictEqual(P.statusOf(SID, s), "pending", s);
  assert.strictEqual(P.kv(part(main, "overlap").out, "OVERLAP"), "no", "the merge of part 1 is not an overlap");
  w = start(2);
  assert.deepStrictEqual(files(w.wt), ["a.txt", "b.txt"]);
  part(w.wt, "split", "--set-aside");
  assert.deepStrictEqual(files(w.wt), ["a.txt", "b.txt", "c.txt"]);
  assert.deepStrictEqual(release(w), ["A\tb.txt"]);

  // Part 3: what is left is the removal, and nothing follows it.
  assert.match(nextStep(), /\b3\/3\b/);
  assert.strictEqual(P.kv(part(main, "overlap").out, "OVERLAP"), "no");
  w = start(3);
  assert.deepStrictEqual(release(w), ["D\tc.txt"]);
  const last = nextStep();
  assert.deepStrictEqual(reasons(), ["release-part", "release-part"], "no boundary after the last part");
  assert.match(last, /pre_final_report_gate|session-close/, last);
  const state = io().readState(SID);
  assert.strictEqual(F.need(P.M.parts, "hasUnreleasedParts")(state), false);
  assert.deepStrictEqual(P.eventsOf(SID, "release_part_delivered").map((e) => [e.part, e.env.PR_NUMBER]), [[1, "101"], [2, "102"], [3, "103"]]);
  const pulls = V.register(SID).match(/\/pull\/\d+/g) || [];
  for (const n of [101, 102, 103]) assert.ok(pulls.includes(`/pull/${n}`), `the final report names PR ${n}`);
});
caseEnd();

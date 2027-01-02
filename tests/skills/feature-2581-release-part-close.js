"use strict";
// Tests: skills/issue-close-finalize/scripts/issue-close-finalize-driver.js, skills/worktree-end/scripts/worktree-end-driver/cascade.js
// Tags: feature-2581, release-part, issue-close, history, skill-driver, scope:issue-specific, TL2, pwsh-not-required
// #2581: an issue with a release part left is not closed, and its history is written once, with the last PR.
// TL3 gap (what this test does NOT catch): the entry that bin/compose-doc-append-entry writes on the forge.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const WE = require("./feature-3331-drivers-release/worktree-end");
const { finalizeDispatches } = require("./feature-3331-drivers-release/dispatch");
const P = require("../lib/release-part-fixture");

const { E, H, S } = WE;
const { W } = E;
after(W.cleanup);
const TWO = P.PARTS.slice(0, 2);
const { main } = WE.X.repo;

// --- /issue-close-finalize ---
const { expectPasses } = finalizeDispatches(E, main);
function at(point, sid, result) {
  const file = path.join(E.root, "skills/issue-close-finalize/scripts/issue-close-finalize-driver.js");
  return Object.assign(W.spawn(process.execPath, [file, "--at", point, "--session", sid, "--result", result], { root: E.root, cwd: main }), { sid });
}
// standing(events, issues): a session at its closing steps, with these release events.
function standing(events = [], issues = ["#12"]) {
  E.cli({ [S.targets]: "TARGET #12\n" });
  const sid = W.session("pre_final_report_gate");
  E.intent(sid, issues);
  if (events.length) P.append(sid, ...events);
  return sid;
}
const refused = (r) => {
  H.assertAction(r, "stop");
  for (const command of [/release-part end/, /next-step/]) assert.match(r.out, command);
  assert.doesNotMatch(r.runs.join("\n"), /worker-dispatch/, r.show);
};

caseBegin("no-issue-of-the-session-closes-while-a-part-is-left", "skills/issue-close-finalize/scripts/issue-close-finalize-driver.js");
test("no-issue-of-the-session-closes-while-a-part-is-left", () => {
  const left = standing([P.declared(TWO), P.delivered(1)], ["#12", "#13"]);
  for (const result of ["from-session", "12", "13"]) refused(at("start", left, result));
  // Another issue is not the business of this session's release parts.
  expectPasses(at("start", left, "77"), ["initial"], { n: 77 });
});
test("the last part, an ended split and a session without parts close as before", () => {
  const last = standing([P.declared(TWO), P.delivered(1)]);
  P.boundary(last);
  refused(at("start", last, "from-session"));
  P.settle(last, P.PART_STEPS());
  P.append(last, P.delivered(2));
  const ended = standing([P.declared(TWO), P.delivered(1), P.ended(1)]);
  for (const sid of [last, ended, standing()]) expectPasses(at("start", sid, "from-session"), ["initial"]);
});
caseEnd();

// closed(prList): the run of #12 to its end, with this list in the worker's state file.
function closed(prList) {
  const sid = standing();
  expectPasses(at("start", sid, "from-session"), ["initial"]);
  const write = (phase) => E.control(sid, "finalize-state-12.json", {
    schema_version: 4, root_issue_number: 12, current_issue_number: 12, owner_repo: "example/widget", script_checkout_root: E.root,
    target_main_root: "C:/fixture", phase, triage_action: "close", g5_loop_iteration: 1, merge_commit: P.sha(2),
    proposal_counters: { accepted: 0, declined: 0, skipped: 0 },
    g5_history: [{ iteration: 1, issue_number: 12, proposal_status: "skipped", proposal_parent: null, user_decision: "", g5_3a_completed: false, recursion_completed: false }],
    ...(prList === undefined ? {} : { pr_list: prList }),
  });
  write("init_done");
  expectPasses(at("loop", sid, "init_done"), ["loop_step:decline"]);
  write("terminal");
  expectPasses(at("loop", sid, "terminal"), ["finalize_terminal"]);
  const r = at("terminal", sid, "complete");
  H.assertAction(r, "done");
  return r;
}

caseBegin("the-prs-of-an-issue-are-shown-when-there-are-several", "skills/issue-close-finalize/scripts/issue-close-finalize-driver.js");
test("the-prs-of-an-issue-are-shown-when-there-are-several", () => {
  const several = closed(`101:${P.sha(1)},102:${P.sha(2)}`);
  for (const pr of [/#101\b/, /#102\b/]) assert.match(several.out, pr, several.show);
  const plain = closed().lines;
  for (const one of ["", `102:${P.sha(2)}`]) assert.deepStrictEqual(closed(one).lines, plain);
});
caseEnd();

// --- the history entry that /worktree-end prints ---
// cascade(events, issues): /worktree-end after the worktree of the last of `events`' parts is gone.
function cascade(events, issues = ["#12"]) {
  if (!fs.existsSync(WE.X.repo.wt)) WE.fresh();
  const { sid } = WE.begin();
  E.intent(sid, issues);
  const notes = path.join(W.tmp, "notes backup", sid, "WORKTREE_NOTES.md");
  fs.mkdirSync(path.dirname(notes), { recursive: true });
  fs.writeFileSync(notes, "# Notes\n\n## History Notes\n\n- last work (#12)\n\n## Changelog Notes\n\n- last change\n");
  const env = { ...P.envOf(2), NOTES_BACKUP_PATH: notes };
  events(sid, env);
  P.settle(sid, P.PART_STEPS().slice(0, -1));
  WE.call("backup", sid, { result: "dry_run_complete" });
  WE.call("backup", sid, { result: "copied" });
  WE.envFile(sid, { ...env, BRANCH: WE.X.repo.branch, PR_TITLE: "demo" });
  W.git(WE.X.repo.main, "worktree", "remove", "--force", WE.X.repo.wt);
  const r = WE.call("remove", sid, { result: "removed", cwd: WE.X.repo.main });
  return { r, notes, sid };
}
const payloads = (r) => WE.dispatched(r).filter((d) => d.worker === "doc-append").map((d) => d.payload);
const noted = (text, over = {}) => ({ history_notes: text, ...over });
// lastOfTwo(first): part 1 released with these notes, now at the end of part 2.
const lastOfTwo = (first = P.delivered(1, noted("- first work (#13)"))) => (sid, env) => {
  P.append(sid, P.declared(TWO), ...(first ? [first] : []));
  P.boundary(sid);
  P.append(sid, P.delivered(2, noted("- last work (#12)", { env })));
};
const bare = (refs) => String(refs).replace(/#/g, "");

caseBegin("an-earlier-part-writes-the-changelog-only", "skills/worktree-end/scripts/worktree-end-driver/cascade.js");
test("an-earlier-part-writes-the-changelog-only", () => {
  const first = (sid, env) => P.append(sid, P.declared(TWO), P.delivered(1, { env }));
  const kept = (sid, env) => { lastOfTwo()(sid, env); P.append(sid, P.ended(2, false)); };
  for (const events of [first, kept]) {
    const { r } = cascade(events, ["#12", "#13"]);
    const [only, ...more] = payloads(r);
    assert.ok(only && more.length === 0, r.show);
    assert.deepStrictEqual([only.changelog_only, only.issue, only.prior_prs], [true, undefined, undefined], r.show);
  }
});
caseEnd();

caseBegin("the-last-part-writes-one-entry-per-issue", "skills/worktree-end/scripts/worktree-end-driver/cascade.js");
test("the-last-part-writes-one-entry-per-issue", () => {
  const { r, notes } = cascade(lastOfTwo(), ["#13", "#12"]);
  const docs = payloads(r);
  assert.deepStrictEqual(docs.map((p) => [bare(p.issue), bare(p.all_issues), p.prior_prs, p.pr_number]),
    [["13", "13,12", `101:${P.sha(1)}`, "102"], ["12", "13,12", `101:${P.sha(1)}`, "102"]], r.show);
  for (const p of docs) assert.notStrictEqual(p.changelog_only, true);
  const [file] = docs.map((p) => p.notes_path);
  assert.strictEqual(path.dirname(file), path.dirname(H.norm(notes)), "next to the backup of the notes");
  assert.notStrictEqual(file, H.norm(notes), "the backup itself stays as it was");
  const text = fs.readFileSync(file, "utf8");
  const [history, changelog = ""] = text.split("## Changelog Notes");
  const places = ["- first work (#13)", "- last work (#12)"].map((b) => history.indexOf(b));
  assert.ok(places[0] > -1 && places[0] < places[1], text);
  assert.strictEqual(text.split("- last work (#12)").length, 2, `the last part's notes appear once\n${text}`);
  assert.match(changelog, /- last change/);
});
test("the notes file is made again every time", () => {
  // Left over from a run that stopped; its text must not reach the history.
  const { r, sid } = cascade(lastOfTwo(), ["#12"]);
  const [{ notes_path: file }] = payloads(r);
  fs.writeFileSync(file, "# Notes\n\n## History Notes\n\n- stale\n");
  const again = WE.call("pull", sid, { result: "failed", cwd: WE.X.repo.main });
  assert.strictEqual(payloads(again)[0].notes_path, file);
  const text = fs.readFileSync(file, "utf8");
  assert.ok(!text.includes("- stale") && text.includes("- first work (#13)"), text);
});
caseEnd();

caseBegin("a-list-with-a-gap-writes-nothing", "skills/worktree-end/scripts/worktree-end-driver/cascade.js");
test("a-list-with-a-gap-writes-nothing", () => {
  const { r } = cascade(lastOfTwo(null), ["#12", "#13"]);
  assert.ok(["stop", "blocked"].includes(r.kv.ACTION) && r.kv.REASON, r.show);
  assert.deepStrictEqual(payloads(r), [], r.show);
});
caseEnd();

caseBegin("without-parts-the-history-is-written-as-before", "skills/worktree-end/scripts/worktree-end-driver/cascade.js");
test("without-parts-the-history-is-written-as-before", () => {
  const { r, notes } = cascade(() => {}, ["#12", "#13"]);
  const { main: base, branch } = WE.X.repo;
  const want = WE.docs(base, base, "102", P.sha(2)).payload;
  assert.deepStrictEqual(payloads(r), [{ ...want, branch, notes_path: H.norm(notes), closes_issues_count: 2 }], r.show);
});
caseEnd();

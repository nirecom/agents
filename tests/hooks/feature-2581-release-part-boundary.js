"use strict";
// Tests: hooks/workflow-state/release-parts/boundary.js, hooks/workflow-state/cycle-state.js, bin/workflow/lib/release-part/deliver.js
// Tags: feature-2581, release-part, cycle-boundary, deliver, scope:issue-specific, TL2, pwsh-not-required
// #2581: recording the release of one part, and the boundary that starts the next one. An interruption is
// a clearer of cycle-state.js STATE_FIELD_CLEARERS that fails, which boundary.js must read at run time.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const { makeStubGh } = require("../lib/gh-scripted-stub");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F, io } = P;
const SB = F.makeBase("f2581bd-");
fs.mkdirSync(path.join(SB, "gh"));
fs.mkdirSync(path.join(SB, "transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SB, "transcripts");
const gh = makeStubGh(path.join(SB, "gh"), { fallback: { stderr: "fixture gh failure", exit: 1 } });
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});
const cycle = require(F.rel("hooks/workflow-state/cycle-state.js"));
const close = (sid) => F.need(P.M.boundary, "closeReleasePart")(sid);
const boundaries = (sid) => P.eventsOf(sid, "cycle_boundary");

// world(sid): three parts declared, a linked worktree of part 1, the fields and control files of its release.
function world(sid) {
  const main = F.makeRepo(path.join(SB, sid, "main"));
  F.git(["-C", main, "remote", "add", "origin", "https://github.com/example/widget.git"]);
  const wt = F.addWorktree(main, path.join(SB, sid, "wt"), "feature/fixture");
  P.session(sid, { step: "cleanup", cwd: main, parts: P.PARTS });
  F.enterWorktree(sid, wt);
  io().recordSessionWorktree(sid, wt);
  io().setDeliveryProfile(sid, { deliveryPath: "pull_request", autoMergePr: "off", source: "default", origin: "fixture" });
  io().updateTopLevel(sid, (r) => { r.merge_base_baseline = { sha: P.sha(0), ref: "main" }; });
  io().setLastPushedSha(sid, P.sha(1));
  const notes = path.join(SB, sid, "WORKTREE_NOTES.md");
  fs.writeFileSync(notes, "# Notes\n\n## History Notes\n\n- part one is out\n\n## Changelog Notes\n\n(none)\n");
  const env = P.envOf(1, { WORKTREE_PATH: wt.replace(/\\/g, "/"), NOTES_BACKUP_PATH: notes.replace(/\\/g, "/") });
  P.control(sid, "final-report-env.json", env);
  return { sid, main, wt, env };
}
// released(sid): the world once part 1 is merged, recorded and cleaned up.
function released(sid) {
  const w = world(sid);
  P.append(sid, P.delivered(1));
  P.settle(sid, ["cleanup"]);
  return w;
}
const deliver = (w, args = [], o = {}) => P.cli(["deliver", "--session", w.sid, ...args],
  { cwd: w.wt, env: { ...process.env, ...gh.env, AGENTS_MAIN_ROOT: F.ROOT } , ...o });
function deliverRefused(w, args, name) {
  const before = P.rawEvents(w.sid).length;
  const r = deliver(w, args);
  assert.ok(r.rc !== 0 && r.rc !== null && r.err.trim(), `${name}\n${r.show}`);
  assert.strictEqual(P.rawEvents(w.sid).length, before, name);
}

// assertClosed(sid): the boundary happened exactly once and the next part starts at branching_complete.
function assertClosed(sid) {
  assert.deepStrictEqual(boundaries(sid).map((e) => [e.reason, e.closed_cycle]), [["release-part", 1]]);
  const state = io().readState(sid);
  for (const step of P.PART_STEPS()) assert.strictEqual(P.statusOf(sid, step), "pending", step);
  for (const step of ["workflow_init", "clarify_intent", "outline", "detail"]) assert.strictEqual(P.statusOf(sid, step), "complete", step);
  assert.deepStrictEqual([state.session_worktree || null, state.last_pushed_sha || null, state.merge_base_baseline || null], [null, null, null]);
  assert.deepStrictEqual([state.delivery_path, state.auto_merge_pr], ["pull_request", "off"]);
  const dir = P.controlDir(sid);
  assert.ok(!fs.existsSync(path.join(dir, "final-report-env.json")));
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, "cycle-archive")), ["1"]);
  assert.ok(fs.existsSync(path.join(dir, "cycle-archive", "1", "final-report-env.json")));
}

caseBegin("boundary-returns-the-steps-and-clears-three-fields", "hooks/workflow-state/release-parts/boundary.js");
test("boundary-returns-the-steps-and-clears-three-fields", () => {
  released("bd-plain");
  // A mark on a step that is already pending must go as well.
  P.settle("bd-plain", ["user_verification"], "pending");
  P.append("bd-plain", { kind: "step_annotation", step: "user_verification", key: "reset_reason", value: "post-merge", ...P.DECL });
  assert.strictEqual(close("bd-plain").closed, true);
  assertClosed("bd-plain");
  assert.ok(!(io().readState("bd-plain").steps.user_verification || {}).reset_reason, "the mark of the last approval is gone");
  assert.strictEqual(close("bd-plain").closed, false, "a second call does nothing");
  assertClosed("bd-plain");
});
caseEnd();

caseBegin("interrupted-boundary-converges", "hooks/workflow-state/release-parts/boundary.js");
test("interrupted-boundary-converges", () => {
  const fields = ["session_worktree", "last_pushed_sha", "merge_base_baseline"];
  for (const field of fields) {
    for (const when of ["before", "after"]) {
      const sid = `bd-stop-${when}-${field}`;
      released(sid);
      const real = cycle.STATE_FIELD_CLEARERS[field];
      cycle.STATE_FIELD_CLEARERS[field] = (s) => {
        if (when === "after") real(s);
        throw new Error("fixture: interrupted");
      };
      let first;
      try { first = close(sid); } finally { cycle.STATE_FIELD_CLEARERS[field] = real; }
      assert.strictEqual(first.closed, false, sid);
      assert.ok(first.message, `${sid}: the stop names its cause`);
      assert.deepStrictEqual(boundaries(sid), [], sid);
      assert.strictEqual(P.statusOf(sid, "cleanup"), "complete", sid);
      assert.strictEqual(close(sid).closed, true, sid);
      assertClosed(sid);
    }
  }
});
caseEnd();

caseBegin("boundary-waits-for-every-condition", "hooks/workflow-state/release-parts/boundary.js");
test("boundary-waits-for-every-condition", () => {
  const stays = (sid, name) => {
    const r = close(sid);
    assert.strictEqual(r.closed, false, name);
    assert.deepStrictEqual(boundaries(sid), [], name);
    assert.ok(fs.existsSync(path.join(P.controlDir(sid), "final-report-env.json")), `${name}: nothing is archived`);
    return r;
  };
  world("bd-no-cleanup");
  P.append("bd-no-cleanup", P.delivered(1));
  stays("bd-no-cleanup", "cleanup is pending");
  // Work thrown away before its merge: cleanup runs, but no part was released.
  world("bd-dropped");
  P.settle("bd-dropped", ["merge_to_main"], "pending");
  P.settle("bd-dropped", ["cleanup"]);
  assert.ok(!stays("bd-dropped", "the work was dropped").command, "a dropped work has no record to add");
  world("bd-no-record");
  P.settle("bd-no-record", ["cleanup"]);
  assert.match(stays("bd-no-record", "only the record is missing").command, /release-part deliver .*--pr/);
  world("bd-last");
  P.append("bd-last", P.declared(P.PARTS.slice(0, 1)), P.delivered(1));
  P.settle("bd-last", ["cleanup"]);
  stays("bd-last", "the last part");
});
caseEnd();

caseBegin("next-step-runs-the-boundary", "hooks/workflow-state/release-parts/boundary.js");
test("next-step-runs-the-boundary", () => {
  const w = released("bd-next");
  const env = { ...process.env, ...gh.env, CLAUDE_PROJECT_DIR: w.main };
  const ask = () => F.runNode([F.rel("bin/workflow/next-step"), "--session", w.sid], { cwd: w.main, env });
  const r = ask();
  assertClosed(w.sid);
  assert.ok(!/^ACTION=(?:abort|blocked|done)/m.test(r.out), r.out + r.err);
  ask();
  assertClosed(w.sid);
});
caseEnd();

caseBegin("workflow-init-between-merge-and-boundary-keeps-the-release", "hooks/workflow-state/cycle-state.js");
test("workflow-init-between-merge-and-boundary-keeps-the-release", () => {
  const w = world("bd-init");
  P.append(w.sid, P.delivered(1));
  const before = JSON.stringify(io().readState(w.sid).steps);
  assert.strictEqual(cycle.isPreviousCycleClosed(io().readState(w.sid)), false);
  assert.strictEqual(cycle.closeCycleIfFinished(w.sid, "reinit-entry"), false);
  assert.strictEqual(JSON.stringify(io().readState(w.sid).steps), before);
  assert.ok(fs.existsSync(path.join(P.controlDir(w.sid), "final-report-env.json")));
});
caseEnd();

caseBegin("deliver-records-env-and-history-notes", "bin/workflow/lib/release-part/deliver.js");
test("deliver-records-env-and-history-notes", () => {
  const w = world("dl-plain");
  for (const turn of ["first", "again"]) {
    const r = deliver(w);
    assert.strictEqual(r.rc, 0, `${turn}\n${r.show}`);
    const events = P.eventsOf(w.sid, "release_part_delivered");
    assert.strictEqual(events.length, 1, turn);
    assert.strictEqual(events[0].part, 1);
    assert.deepStrictEqual(events[0].env, w.env);
    assert.match(events[0].history_notes, /part one is out/);
    assert.doesNotMatch(events[0].history_notes, /Changelog/);
  }
});
caseEnd();

caseBegin("deliver-reads-the-env-of-another-session", "bin/workflow/lib/release-part/deliver.js");
test("deliver-reads-the-env-of-another-session", () => {
  const w = world("dl-down");
  fs.rmSync(path.join(P.controlDir(w.sid), "final-report-env.json"));
  P.session("dl-up");
  P.control("dl-up", "final-report-env.json", w.env);
  const r = deliver(w, ["--env-session", "dl-up"]);
  assert.strictEqual(r.rc, 0, r.show);
  assert.strictEqual(P.eventsOf(w.sid, "release_part_delivered").length, 1);
  assert.strictEqual(P.eventsOf("dl-up", "release_part_delivered").length, 0);
});
caseEnd();

caseBegin("deliver-refuses-an-env-of-another-release", "bin/workflow/lib/release-part/deliver.js");
test("deliver-refuses-an-env-of-another-release", () => {
  const w = world("dl-bad");
  const envs = [["another branch", { ...w.env, BRANCH: "feature/other" }], ["an empty merge commit", { ...w.env, MERGE_SHA: "" }],
    ["no PR number", { ...w.env, PR_NUMBER: "" }], ["a broken file", "{\"PR_NUMBER\": "]];
  for (const [name, value] of envs) {
    P.control(w.sid, "final-report-env.json", value);
    deliverRefused(w, [], name);
  }
  fs.rmSync(path.join(P.controlDir(w.sid), "final-report-env.json"));
  deliverRefused(w, [], "no env file");
  P.control(w.sid, "final-report-env.json", w.env);
  assert.strictEqual(deliver(w).rc, 0, "the corrected env passes");
  P.control(w.sid, "final-report-env.json", { ...w.env, PR_NUMBER: "555" });
  deliverRefused(w, [], "the same part with another PR");
});
caseEnd();

caseBegin("deliver-without-a-declaration-is-refused", "bin/workflow/lib/release-part/deliver.js");
test("deliver-without-a-declaration-is-refused", () => {
  const w = world("dl-none");
  P.append(w.sid, P.declared([]));
  deliverRefused(w, [], "no release parts");
});
caseEnd();

caseBegin("deliver-by-pr-number-supplies-the-missing-record", "bin/workflow/lib/release-part/deliver.js");
test("deliver-by-pr-number-supplies-the-missing-record", () => {
  const w = world("dl-pr");
  P.append(w.sid, P.delivered(1));
  P.settle(w.sid, ["cleanup"]);
  P.boundary(w.sid);
  fs.rmSync(path.join(P.controlDir(w.sid), "final-report-env.json"), { force: true });
  P.settle(w.sid, P.PART_STEPS());
  const answer = (o) => gh.setSpec({ rules: [{ match: "pr view 102", stdout: { number: 102, title: "part 2", url: "https://github.com/example/widget/pull/102",
    state: "MERGED", headRefName: "feature/fixture-2", mergedAt: "2027-01-01T00:00:00Z", mergeCommit: { oid: P.sha(2) }, ...o } }], fallback: { stderr: "fixture gh failure", exit: 1 } });
  const at = { cwd: w.main };
  const refused = (pr, name) => {
    const r = deliver(w, ["--pr", pr], at);
    assert.ok(r.rc !== 0 && r.err.trim(), `${name}\n${r.show}`);
    assert.strictEqual(P.eventsOf(w.sid, "release_part_delivered").length, 1, name);
  };
  refused("101", "a PR recorded for another part");
  refused("102", "the forge cannot be read");
  answer({ state: "OPEN", mergeCommit: null, mergedAt: null });
  refused("102", "a PR that is not merged");
  refused("x", "not a number");
  answer({});
  const r = deliver(w, ["--pr", "102"], at);
  assert.strictEqual(r.rc, 0, r.show);
  const last = P.eventsOf(w.sid, "release_part_delivered").pop();
  assert.deepStrictEqual([last.part, last.env.PR_NUMBER, last.env.MERGE_SHA], [2, "102", P.sha(2)]);
  assert.strictEqual(close(w.sid).closed, true, "the record lets the boundary pass");
});
caseEnd();

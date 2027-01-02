"use strict";
// Tests: bin/workflow/release-part, bin/workflow/lib/release-part/split.js, bin/workflow/lib/release-part/set-aside.js
// Tags: feature-2581, release-part, split, set-aside, scope:issue-specific, TL2, pwsh-not-required
// #2581: starting a split halfway, and setting the rest of the working tree aside without losing any of it.
// An interruption is rebuilt from what each step leaves behind: a branch without an event, a saved event,
// or a worktree that is only partly back at its base.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const { makeStubGh } = require("../lib/gh-scripted-stub");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F, io } = P;
const SB = F.makeBase("f2581sp-");
for (const d of ["gh", "transcripts"]) fs.mkdirSync(path.join(SB, d));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SB, "transcripts");
const gh = makeStubGh(path.join(SB, "gh"), { rules: [{ match: "pr list", stdout: [] }], fallback: { stderr: "fixture gh failure", exit: 1 } });
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const BASE = { "a.txt": "a base\n", "c.txt": "c base\n", "shared.txt": "shared base\n" };
const PARTS = [P.part(1, "reader", ["a.txt", "shared.txt"]), P.part(2, "writer", ["b.txt", "shared.txt"]), P.part(3, "removal", ["c.txt"], true)];
const put = (dir, files) => { for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text); };
const text = (dir, f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : null);

// world(sid, o): a worktree holding the work of all three parts: a.txt committed, shared.txt edited,
// b.txt untracked, c.txt deleted, next to the two things a set-aside never takes.
function world(sid, { step = "write_tests", parts = PARTS } = {}) {
  const main = F.makeRepo(path.join(SB, sid, "main"));
  put(main, { ...BASE, ".gitignore": "ignored.txt\n" });
  F.git(["-C", main, "add", "."]);
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "base"]);
  const base = F.git(["-C", main, "rev-parse", "HEAD"]).trim();
  F.git(["-C", main, "update-ref", "refs/remotes/origin/main", base]);
  F.git(["-C", main, "remote", "add", "origin", "https://github.com/example/widget.git"]);
  const wt = F.addWorktree(main, path.join(SB, sid, "wt"), "feature/fixture");
  put(wt, { "a.txt": "a new\n" });
  F.git(["-C", wt, "commit", "-q", "--no-verify", "-am", "part of the work"]);
  put(wt, { "shared.txt": "shared new\n", "b.txt": "b new\n", "ignored.txt": "x\n", "WORKTREE_NOTES.md": "notes\n" });
  fs.rmSync(path.join(wt, "c.txt"));
  P.session(sid, { step, cwd: main, parts });
  F.enterWorktree(sid, wt);
  io().recordSessionWorktree(sid, wt);
  return { sid, main, wt, base };
}
const env = () => ({ ...process.env, ...gh.env, AGENTS_MAIN_ROOT: F.ROOT });
const split = (w, ...args) => P.cli(["split", "--session", w.sid, ...args], { cwd: w.wt, env: env() });
const setAside = (w) => {
  const r = split(w, "--set-aside");
  assert.strictEqual(r.rc, 0, r.show);
  return r;
};
const rest = (w, k) => `feature/fixture-rest-${k}`;
const show = (w, ref, f) => F.git(["-C", w.main, "show", `${ref}:${f}`]);
const rev = (w, ref) => F.git(["-C", w.main, "rev-parse", ref]).trim();
const events = (w) => P.eventsOf(w.sid, "release_part_set_aside").map((e) => [e.part, e.attempt, e.status]);
const branches = (w) => F.git(["-C", w.main, "for-each-ref", "--format=%(refname:short)", "refs/heads/feature/fixture-rest-*"]).split("\n").filter(Boolean);

// assertSaved(w, k): branch k holds the whole work as one commit on the base.
function assertSaved(w, k, want = {}) {
  const b = rest(w, k);
  assert.strictEqual(rev(w, `${b}^`), w.base, "the parent is the merge base");
  const files = F.git(["-C", w.main, "diff", "--name-status", "--no-renames", w.base, b]).trim().split("\n").sort();
  assert.deepStrictEqual(files, ["A\tb.txt", "D\tc.txt", "M\ta.txt", "M\tshared.txt"]);
  for (const [f, body] of Object.entries({ "a.txt": "a new\n", "b.txt": "b new\n", "shared.txt": "shared new\n", ...want })) {
    assert.strictEqual(show(w, b, f), body, f);
  }
}
// assertShrunk(w): only the files of the current part keep their change.
function assertShrunk(w) {
  assert.deepStrictEqual(["a.txt", "shared.txt", "b.txt", "c.txt"].map((f) => text(w.wt, f)), ["a new\n", "shared new\n", null, BASE["c.txt"]]);
  assert.deepStrictEqual([text(w.wt, "ignored.txt"), text(w.wt, "WORKTREE_NOTES.md")], ["x\n", "notes\n"]);
}

caseBegin("split-answers-by-point", "bin/workflow/lib/release-part/split.js");
test("split-answers-by-point", () => {
  const rows = [
    ["sp-detail", { step: "detail", parts: null }, [], "before-detail", "", 0],
    ["sp-work", { step: "write_code", parts: null }, [], "before-push", "later,set-aside", 0],
    ["sp-pushed", { step: "user_verification", parts: null }, [], "before-merge", "later", 0],
    ["sp-merged", { step: "cleanup" }, [], "before-boundary", "", 0],
    ["sp-single", { step: "cleanup", parts: null }, [], "no-later-part", "", 1],
    ["sp-last", { step: "cleanup", parts: PARTS.slice(0, 1) }, [], "no-later-part", "", 1],
    ["sp-ended", { step: "cleanup" }, [P.ended(1)], "ended", "", 1],
  ];
  for (const [sid, o, extra, point, ways, rc] of rows) {
    const w = world(sid, o);
    if (extra.length) P.append(sid, ...extra);
    const before = P.rawEvents(sid).length;
    const r = split(w);
    assert.deepStrictEqual([P.kv(r.out, "POINT"), P.kv(r.out, "WAYS") || "", r.rc === 0 ? 0 : 1], [point, ways, rc], `${sid}\n${r.show}`);
    assert.strictEqual(P.rawEvents(sid).length, before, `${sid}: asking records nothing`);
    assert.strictEqual(text(w.wt, "b.txt"), "b new\n", sid);
  }
});
caseEnd();

caseBegin("set-aside-saves-everything-then-shrinks", "bin/workflow/lib/release-part/set-aside.js");
test("set-aside-saves-everything-then-shrinks", () => {
  const w = world("sa-plain");
  const store = require(F.rel("bin/lib/review-baseline/store.js"));
  const blob = F.git(["-C", w.wt, "rev-parse", "HEAD:a.txt"]).trim();
  const key = { sid: w.sid, format: "test-review", cwd: w.wt };
  store.recordBaseline({ ...key, sent: { entries: { "a.txt": blob }, modes: {}, withheld: [], dropped: [] }, meta: {} });
  assert.ok(store.readBaseline(key), "fixture: a baseline of the whole work exists");
  const r = setAside(w);
  assertSaved(w, 1);
  assertShrunk(w);
  assert.deepStrictEqual(events(w), [[1, 1, "saved"], [1, 1, "done"]]);
  const last = P.eventsOf(w.sid, "release_part_set_aside").pop();
  assert.deepStrictEqual([last.branch, last.commit], [rest(w, 1), rev(w, rest(w, 1))]);
  assert.deepStrictEqual([P.kv(r.out, "BRANCH"), P.kv(r.out, "COMMIT")], [last.branch, last.commit]);
  assert.deepStrictEqual(r.out.match(/^SHARED=.*$/gm), ["SHARED=shared.txt"]);
  assert.strictEqual(store.readBaseline(key), null, "the next review does not start from the whole work");
});
caseEnd();

caseBegin("set-aside-needs-pending-test-steps", "bin/workflow/lib/release-part/set-aside.js");
test("set-aside-needs-pending-test-steps", () => {
  for (const step of ["review_tests", "review_security"]) {
    const w = world(`sa-${step}`, { step });
    const r = split(w, "--set-aside");
    assert.ok(r.rc !== 0 && r.rc !== null, r.show);
    assert.match(r.out + r.err, /RESET_FROM_write_tests/);
    assert.deepStrictEqual([events(w), branches(w)], [[], []], "nothing is saved");
    assert.strictEqual(text(w.wt, "b.txt"), "b new\n");
  }
});
caseEnd();

caseBegin("set-aside-is-refused-outside-its-window", "bin/workflow/release-part");
test("set-aside-is-refused-outside-its-window", () => {
  for (const [sid, o] of [["sa-none", { parts: null }], ["sa-pushed", { step: "user_verification" }], ["sa-merged", { step: "cleanup" }]]) {
    const w = world(sid, o);
    const r = split(w, "--set-aside");
    assert.ok(r.rc !== 0 && r.err.trim(), `${sid}\n${r.show}`);
    assert.deepStrictEqual([events(w), branches(w)], [[], []], sid);
  }
  const w = world("sa-usage");
  for (const args of [["split"], ["split", "--session", w.sid, "--bogus"], ["bogus", "--session", w.sid], []]) {
    const r = P.cli(args, { cwd: w.wt, env: env() });
    assert.strictEqual(r.rc, 2, `${args.join(" ")}\n${r.show}`);
  }
});
caseEnd();

caseBegin("stop-between-branch-and-event-uses-a-new-number", "bin/workflow/lib/release-part/set-aside.js");
test("stop-between-branch-and-event-uses-a-new-number", () => {
  const w = world("sa-orphan");
  F.git(["-C", w.main, "branch", rest(w, 1), w.base]);
  setAside(w);
  assert.strictEqual(rev(w, rest(w, 1)), w.base, "the branch left behind is untouched");
  assertSaved(w, 2);
  assertShrunk(w);
  assert.deepStrictEqual(events(w), [[1, 2, "saved"], [1, 2, "done"]]);
});
caseEnd();

// savedOnly(sid): what a stop right after the `saved` event leaves: the commit, its branch, its event.
function savedOnly(sid) {
  const w = world(sid);
  setAside(w);
  const commit = rev(w, rest(w, 1));
  const state = io().readRawState(sid);
  state.events = state.events.filter((e) => !(e.kind === "release_part_set_aside" && e.status === "done"));
  state.events.forEach((e, i) => { e.seq = i + 1; });
  require(F.rel("hooks/workflow-state/state-io/core.js")).writeStateLocked(sid, state);
  put(w.wt, { "b.txt": "b new\n" });
  fs.rmSync(path.join(w.wt, "c.txt"));
  assert.deepStrictEqual(events(w), [[1, 1, "saved"]], "fixture: only the save is recorded");
  return { ...w, commit };
}

caseBegin("stop-after-the-save-continues-with-it", "bin/workflow/lib/release-part/set-aside.js");
test("stop-after-the-save-continues-with-it", () => {
  // Files back at their base when it stopped: none, some, or all with only `done` missing.
  for (const [sid, restored] of [["sa-saved", []], ["sa-half", ["b.txt"]], ["sa-restored", ["b.txt", "c.txt"]]]) {
    const w = savedOnly(sid);
    if (restored.includes("b.txt")) fs.rmSync(path.join(w.wt, "b.txt"));
    if (restored.includes("c.txt")) put(w.wt, { "c.txt": BASE["c.txt"] });
    setAside(w);
    assert.deepStrictEqual(branches(w), [rest(w, 1)], sid);
    assert.strictEqual(rev(w, rest(w, 1)), w.commit, sid);
    assertShrunk(w);
    assert.deepStrictEqual(events(w), [[1, 1, "saved"], [1, 1, "done"]], sid);
  }
});
caseEnd();

caseBegin("work-after-a-stopped-save-is-saved-again", "bin/workflow/lib/release-part/set-aside.js");
test("work-after-a-stopped-save-is-saved-again", () => {
  const w = savedOnly("sa-moved");
  put(w.wt, { "b.txt": "b newer\n" });
  setAside(w);
  assert.strictEqual(rev(w, rest(w, 1)), w.commit);
  assertSaved(w, 2, { "b.txt": "b newer\n" });
  assertShrunk(w);
  assert.deepStrictEqual(events(w), [[1, 1, "saved"], [1, 2, "saved"], [1, 2, "done"]]);
});
caseEnd();

caseBegin("a-second-set-aside-gets-its-own-number", "bin/workflow/lib/release-part/set-aside.js");
test("a-second-set-aside-gets-its-own-number", () => {
  const w = world("sa-twice");
  setAside(w);
  const first = rev(w, rest(w, 1));
  put(w.wt, { "b.txt": "b again\n" });
  setAside(w);
  assert.strictEqual(rev(w, rest(w, 1)), first);
  assert.strictEqual(show(w, rest(w, 2), "b.txt"), "b again\n");
  assertShrunk(w);
  // The next part takes its own file and sets the removal aside once more.
  P.nextPart(w.sid, 1);
  put(w.wt, { "b.txt": "b again\n" });
  fs.rmSync(path.join(w.wt, "c.txt"));
  P.settle(w.sid, ["branching_complete"]);
  io().recordSessionWorktree(w.sid, w.wt);
  setAside(w);
  assert.deepStrictEqual(events(w).filter((e) => e[2] === "done"), [[1, 1, "done"], [1, 2, "done"], [2, 3, "done"]]);
  assert.deepStrictEqual([text(w.wt, "a.txt"), text(w.wt, "b.txt"), text(w.wt, "c.txt")], [BASE["a.txt"], "b again\n", BASE["c.txt"]]);
});
caseEnd();

caseBegin("a-differing-file-stops-before-anything-is-restored", "bin/workflow/lib/release-part/set-aside.js");
test("a-differing-file-stops-before-anything-is-restored", () => {
  const w = savedOnly("sa-differs");
  put(w.wt, { "c.txt": "written meanwhile\n" });
  const restoreToBase = F.need("bin/workflow/lib/release-part/set-aside.js", "restoreToBase");
  const at = { cwd: w.wt, base: w.base, commit: w.commit, files: ["b.txt", "c.txt"] };
  const r = restoreToBase(at);
  assert.deepStrictEqual([r.ok, r.differing], [false, ["c.txt"]]);
  assert.deepStrictEqual([text(w.wt, "b.txt"), text(w.wt, "c.txt")], ["b new\n", "written meanwhile\n"]);
  // A file already at its base is not a difference.
  put(w.wt, { "c.txt": BASE["c.txt"] });
  assert.strictEqual(restoreToBase(at).ok, true);
  assertShrunk(w);
});
caseEnd();

caseBegin("old-evidence-does-not-complete-the-steps-again", "bin/workflow/lib/release-part/set-aside.js");
test("old-evidence-does-not-complete-the-steps-again", () => {
  const w = world("sa-evidence", { step: "review_security" });
  const steps = ["write_tests", "review_tests", "write_code", "run_tests"];
  P.settle(w.sid, steps, "pending");
  setAside(w);
  const { reconcileEffectiveState } = require(F.rel("hooks/workflow-state/effective-state.js"));
  const view = reconcileEffectiveState(io().readState(w.sid), w.sid, { repoDir: w.wt }).steps;
  for (const s of steps) {
    assert.notStrictEqual(P.statusOf(w.sid, s), "complete", s);
    assert.notStrictEqual((view[s] || {}).status, "complete", s);
  }
});
caseEnd();

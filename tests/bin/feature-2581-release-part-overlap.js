"use strict";
// Tests: bin/workflow/lib/release-part/overlap.js
// Tags: feature-2581, release-part, overlap, scope:issue-specific, TL2, pwsh-not-required
// #2581: before the next release part starts, the files of the parts still to come are compared with
// what changed on main since the last look, and the issue must still be open.
const { isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const { makeStubGh } = require("../lib/gh-scripted-stub");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F } = P;
const SB = F.makeBase("f2581ov-");
for (const d of ["gh", "transcripts"]) fs.mkdirSync(path.join(SB, d));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SB, "transcripts");
const gh = makeStubGh(path.join(SB, "gh"), {});
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const FILES = ["a.txt", "b.txt", "c.txt", "other.txt"];
// issue(state): what the forge answers for the issue; null is a failing forge.
const issue = (state) => gh.setSpec({
  rules: state === null ? [] : [
    { match: "issue view .*(?:--jq|-q) ", stdout: state },
    { match: "issue view ", stdout: { state, number: 12, comments: [] } },
    { match: "api ", stdout: { state: state.toLowerCase(), number: 12 } },
  ],
  fallback: { stderr: "fixture gh failure", exit: 1 },
});
const head = (w) => F.git(["-C", w.main, "rev-parse", "HEAD"]).trim();
// onMain(w, ...files): one more commit on main, here and at origin.
function onMain(w, ...files) {
  for (const f of files) fs.appendFileSync(path.join(w.main, f), "changed\n");
  F.git(["-C", w.main, "add", "."]);
  F.git(["-C", w.main, "commit", "-q", "--no-verify", "-m", `change ${files.join(" ")}`]);
  F.git(["-C", w.main, "push", "-q", "origin", "HEAD:main"]);
  F.git(["-C", w.main, "fetch", "-q", "origin"]);
  return head(w);
}
// world(sid): part 1 (a.txt) is merged as its own commit and the session stands at the start of part 2.
function world(sid, { start, parts = P.PARTS } = {}) {
  const origin = path.join(SB, sid, "origin.git");
  const main = F.makeRepo(path.join(SB, sid, "main"));
  F.git(["init", "-q", "--bare", "-b", "main", origin], SB);
  F.git(["-C", main, "branch", "-M", "main"]);
  F.git(["-C", main, "remote", "add", "origin", origin]);
  const w = { sid, main };
  onMain(w, ...FILES);
  w.start = head(w);
  P.session(sid, { step: "branching_complete", cwd: main });
  fs.writeFileSync(P.planFile(sid, "intent"), "# Intent\n\n## Issues\n\n- #12: fixture\n");
  P.append(sid, { kind: "plan_approval", step: "clarify_intent", source: "confirm-sentinel", reason: "fixture", artifact_sha256: require(F.rel("hooks/workflow-state/completion-approval")).computeArtifactSha(sid, "clarify_intent"), artifact_session_id: sid, artifact_hash_status: "recorded", provenance: "observed", origin: "fixture" });
  P.append(sid, P.declared(parts, start || w.start));
  w.own = onMain(w, "a.txt", "b.txt");
  P.release(sid, 1, { upTo: "cleanup" });
  const state = P.io().readRawState(sid);
  const mine = state.events.find((e) => e.kind === "release_part_delivered");
  mine.env = P.envOf(1, { MERGE_SHA: w.own });
  require(F.rel("hooks/workflow-state/state-io/core.js")).writeStateLocked(sid, state);
  P.boundary(sid);
  issue("OPEN");
  return w;
}
const env = () => ({ ...process.env, ...gh.env, AGENTS_MAIN_ROOT: F.ROOT });
const overlap = (w, ...args) => P.cli(["overlap", "--session", w.sid, ...args], { cwd: w.main, env: env() });
const checks = (w) => P.eventsOf(w.sid, "release_parts_checked").map((e) => [e.part, e.main_commit]);
const files = (r) => (r.out.match(/^FILE=.*$/gm) || []).map((l) => l.slice(5)).sort();
const answer = (r) => [P.kv(r.out, "OVERLAP"), files(r)];
const nextStep = (w) => F.runNode([F.rel("bin/workflow/next-step"), "--session", w.sid], { cwd: w.main, env: { ...env(), CLAUDE_PROJECT_DIR: w.main } }).out;

test("no overlap: the own PR does not count, and the look is recorded", () => {
  const w = world("ov-none");
  const now = onMain(w, "other.txt");
  const r = overlap(w);
  assert.strictEqual(r.rc, 0, r.show);
  assert.deepStrictEqual(answer(r), ["no", []], r.show);
  assert.deepStrictEqual(checks(w), [[2, now]]);
});

test("a changed file of a part still to come is named and nothing is recorded", () => {
  const w = world("ov-yes");
  onMain(w, "c.txt", "other.txt");
  const r = overlap(w);
  assert.deepStrictEqual(answer(r), ["yes", ["c.txt"]], r.show);
  assert.deepStrictEqual(checks(w), []);
  // Another change to a file the own PR also touched still counts.
  onMain(w, "b.txt");
  assert.deepStrictEqual(answer(overlap(w)), ["yes", ["b.txt", "c.txt"]]);
});

test("a changed file of a part that is already released is no overlap", () => {
  const w = world("ov-past");
  onMain(w, "a.txt");
  assert.deepStrictEqual(answer(overlap(w)), ["no", []]);
});

test("the next look starts where the last one ended", () => {
  const w = world("ov-again");
  onMain(w, "c.txt");
  const r = overlap(w, "--no-change");
  assert.strictEqual(r.rc, 0, r.show);
  const seen = head(w);
  assert.deepStrictEqual(checks(w), [[2, seen]]);
  assert.deepStrictEqual(answer(overlap(w)), ["no", []], "the change was looked at");
  onMain(w, "b.txt");
  assert.deepStrictEqual(answer(overlap(w)), ["yes", ["b.txt"]], "only what came after");
  // A plan that was approved again is a newer start than the check.
  P.append(w.sid, P.declared(P.PARTS, head(w)));
  assert.deepStrictEqual(answer(overlap(w)), ["no", []], "the declaration is the start now");
});

test("a start that cannot be read counts as an overlap", () => {
  const w = world("ov-lost", { start: P.sha("9") });
  const r = overlap(w);
  assert.strictEqual(P.kv(r.out, "OVERLAP"), "yes", r.show);
  assert.deepStrictEqual(checks(w), []);
  assert.strictEqual(overlap(w, "--no-change").rc, 0, "the user can still say that nothing has to change");
  assert.strictEqual(checks(w).length, 1);
});

test("next-step asks for the look until it is recorded for this part", () => {
  const w = world("ov-next");
  P.append(w.sid, P.checked(1, w.start));
  assert.match(nextStep(w), /release-part overlap/, "a check of part 1 does not count");
  assert.strictEqual(overlap(w).rc, 0);
  assert.doesNotMatch(nextStep(w), /release-part overlap/, "recorded");
  const again = world("ov-next-declared");
  P.append(again.sid, P.declared(P.PARTS, head(again)));
  assert.doesNotMatch(nextStep(again), /release-part overlap/, "approved again after the boundary");
});

test("a closed issue is to be reopened, and an unreadable one does not stop the work", () => {
  const w = world("ov-closed");
  issue("CLOSED");
  const closed = overlap(w);
  assert.match(closed.out, /reopen/, closed.show);
  assert.match(closed.out, /#?12\b/, closed.show);
  const dark = world("ov-dark");
  issue(null);
  const r = overlap(dark);
  assert.deepStrictEqual([r.rc, P.kv(r.out, "OVERLAP")], [0, "no"], r.show);
  assert.match(r.out + r.err, /12\b.*(?:unread|cannot be read|not readable)/, r.show);
  assert.strictEqual(checks(dark).length, 1);
  const open = world("ov-open");
  assert.doesNotMatch(overlap(open).out, /reopen/);
});

test("without parts to come there is nothing to compare", () => {
  const w = world("ov-plain");
  P.append(w.sid, P.ended(1));
  const sole = { sid: P.session("ov-undeclared", { step: "branching_complete", cwd: w.main }), main: w.main };
  for (const x of [w, sole]) {
    const r = overlap(x);
    assert.ok(r.rc !== 0 && r.rc !== null && r.err.trim(), r.show);
    assert.deepStrictEqual(checks(x), []);
  }
  assert.strictEqual(overlap(w, "--bogus").rc, 2);
});

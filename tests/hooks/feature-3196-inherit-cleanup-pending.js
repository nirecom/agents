"use strict";
// Tests: hooks/workflow-state/inheritance/apply.js, bin/workflow/lib/next-step/quiet-exits.js
// Tags: workflow, inheritance, resume-session, session-start, next-step, workflow-abort, regression-3196, TL2, scope:issue-specific, step-reentry, reentry-limit
// #3196: after the state copy `cleanup` is pending through both inheritance entry points, and the
// inherited session is therefore still routed to /worktree-end (after an abort, and after delivery).
// TL3 gap (what this test does NOT catch):
// - whether a live Claude Code host fires SessionStart (the hook is spawned directly here)
// - a real /worktree-end run on the inherited worktree (only next-step's routing is checked)
// Closest-to-action mitigation: none automated. `bin/check-verification-gate.sh --files hooks/session-start.js`
// emits no category, so the WORKFLOW_USER_VERIFIED preflight does not ask about this gap.
const { after: afterAll, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3196-"));
afterAll(() => { process.chdir(os.tmpdir()); restore(); fs.rmSync(SCRATCH, { recursive: true, force: true }); });

const fwd = (p) => p.replace(/\\/g, "/");
const dir = (name) => { const d = path.join(SCRATCH, name); fs.mkdirSync(d, { recursive: true }); return d; };
const REPO = fs.realpathSync.native(dir("repo"));
const TRANSCRIPTS = dir("transcripts");
const BRANCH = "feature/f3196";

gitInit(REPO);
for (const args of [
  ["symbolic-ref", "HEAD", `refs/heads/${BRANCH}`],
  ["-c", "user.email=t@example.com", "-c", "user.name=fixture", "-c", "commit.gpgsign=false",
    "commit", "-q", "--allow-empty", "-m", "init"],
]) {
  assert.strictEqual(spawnSync("git", ["-C", REPO, ...args]).status, 0, `git ${args.join(" ")}`);
}
const CFG = dir("cfg");
fs.writeFileSync(path.join(CFG, ".env"), "PLAN_SYNC_REMOTE_URL=\n");
Object.assign(process.env, {
  AGENTS_MAIN_ROOT: CFG,
  CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS,
  CLAUDE_PROJECT_DIR: REPO,
  PLAN_SYNC_REMOTE_URL: "",
  HOME: dir("home"),
  USERPROFILE: dir("home"),
});
process.chdir(REPO);

const F = require("./feature-2920-workflow-abort/fixture");
const S = F.io();
const { VALID_STEPS } = F.mod("hooks/workflow-state");

let counter = 0;
const newSid = (tag) => `f3196-${tag}-${process.pid}-${++counter}`;
const MAIN = { cwd: REPO, branch: BRANCH };
const context = (where) => ({ cwd: fwd(where.cwd), git_branch: where.branch });

function seedUpstream(tag, cleanup, where = MAIN) {
  const sid = newSid(`${tag}-up`);
  S.writeState(sid, S.createInitialState(sid, context(where)));
  S.markStep(sid, "workflow_init", "complete");
  S.markStep(sid, "research", "complete");
  S.markStep(sid, "cleanup", cleanup);
  return sid;
}

function run(rel, args, input, where = MAIN) {
  const done = spawnSync(process.execPath, [F.rel(rel), ...args], {
    cwd: where.cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: where.cwd }, input, encoding: "utf8", timeout: 40000,
  });
  assert.strictEqual(done.status, 0, `${rel} exit=${done.status} ${done.error || ""} ${done.stderr}`);
  return done.stdout;
}

function adoptByCli(tag, cleanup, where = MAIN) {
  const up = seedUpstream(tag, cleanup, where);
  const down = newSid(`${tag}-down`);
  S.writeState(down, S.createInitialState(down, context(where)));
  run("bin/workflow/adopt-session-state", ["--session", down, "--from", up], undefined, where);
  return { up, down };
}

// The upstream is reached through the downstream's own transcript: a forkedFrom row on the
// downstream side and the SessionStart announce line on the upstream side.
function adoptBySessionStart(tag, cleanup) {
  const up = seedUpstream(tag, cleanup);
  const down = newSid(`${tag}-down`);
  const projectDir = path.join(TRANSCRIPTS, fwd(REPO).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(projectDir, { recursive: true });
  const transcript = (sid) => path.join(projectDir, `${sid}.jsonl`);
  const announce = `{"additionalContext": "Current workflow session_id: ${up}\\nState file: ${fwd(F.statePath(up))}"}`;
  fs.writeFileSync(transcript(up), JSON.stringify({
    type: "attachment",
    attachment: { type: "hook_success", hookEvent: "SessionStart", stdout: announce, exitCode: 0, command: "node session-start.js" },
  }) + "\n");
  fs.writeFileSync(transcript(down), JSON.stringify({
    type: "user", uuid: `u1-${down}`, sessionId: down, forkedFrom: { sessionId: up, messageUuid: "m1" },
  }) + "\n");
  run("hooks/session-start.js", [], JSON.stringify({ session_id: down, source: "resume", transcript_path: fwd(transcript(down)) }));
  return { up, down };
}

// The upstream_session_id assertion keeps a failed inheritance (also a pending cleanup) from passing.
function assertPendingCleanup({ up, down }) {
  assert.strictEqual(F.raw(down).upstream_session_id, up, "inheritance did not happen");
  const state = S.readState(down);
  assert.strictEqual(state.steps.research.status, "complete", "upstream progress was not carried");
  const cleanup = state.steps.cleanup;
  assert.deepStrictEqual([cleanup.status, cleanup.skip_reason], ["pending", undefined]);
}

function nextStep(sid, where = MAIN) {
  const out = run("bin/workflow/next-step", ["--session", sid], undefined, where);
  const field = (name) => {
    const hit = out.match(new RegExp(`^${name}=(.*)$`, "m"));
    return hit ? hit[1].trim().replace(/^['"]|['"]$/g, "") : "";
  };
  return { action: field("ACTION"), skill: field("NEXT_SKILL"), out };
}

// Records everything before cleanup, merge_to_main included, as done by the downstream itself.
function deliver(sid) {
  for (const step of VALID_STEPS.slice(0, VALID_STEPS.indexOf("cleanup"))) F.pushStep(sid, step, "complete");
}

caseBegin("session-start-lineage-leaves-cleanup-pending", "hooks/workflow-state/inheritance/apply.js");
for (const cleanup of ["complete", "skipped"]) {
  test(`SessionStart lineage: upstream cleanup=${cleanup} arrives pending`, () => {
    assertPendingCleanup(adoptBySessionStart(`ss-${cleanup}`, cleanup));
  });
}
caseEnd();

caseBegin("adopt-cli-leaves-cleanup-pending", "hooks/workflow-state/inheritance/apply.js");
for (const cleanup of ["complete", "skipped"]) {
  test(`adopt-session-state --from: upstream cleanup=${cleanup} arrives pending`, () => {
    assertPendingCleanup(adoptByCli(`cli-${cleanup}`, cleanup));
  });
}
caseEnd();

caseBegin("aborted-inherited-session-routes-to-worktree-end", "bin/workflow/lib/next-step/quiet-exits.js");
test("an inherited session that is then aborted is sent to /worktree-end, not reported done", () => {
  const { down } = adoptByCli("abort", "complete");
  F.rawAbort(down, "abort-sentinel");
  const got = nextStep(down);
  assert.deepStrictEqual([got.action, got.skill], ["invoke", "worktree-end"], got.out);
});
caseEnd();

caseBegin("aborted-inherited-session-in-linked-worktree-routes-to-worktree-end", "bin/workflow/lib/next-step/quiet-exits.js");
test("in a linked worktree, an inherited session that is then aborted is sent to /worktree-end", (t) => {
  const where = { cwd: path.join(path.dirname(REPO), "linked"), branch: `${BRANCH}-linked` };
  const git = (...args) => spawnSync("git", ["-C", REPO, ...args], { encoding: "utf8", timeout: 40000 });
  const added = git("worktree", "add", "-q", "-b", where.branch, where.cwd);
  assert.strictEqual(added.status, 0, `git worktree add: ${added.stderr}`);
  t.after(() => git("worktree", "remove", "--force", where.cwd));
  assert.ok(fs.statSync(path.join(where.cwd, ".git")).isFile(), "fixture is not a linked worktree");
  const { up, down } = adoptByCli("abort-linked", "complete", where);
  assert.strictEqual(F.raw(down).upstream_session_id, up, "inheritance did not happen");
  F.rawAbort(down, "abort-sentinel");
  const got = nextStep(down, where);
  assert.deepStrictEqual([got.action, got.skill], ["invoke", "worktree-end"], got.out);
});
caseEnd();

// #3249 S1: the session-inherit clear that returns cleanup to pending no longer resets its reentry count.
caseBegin("inherit-keeps-cleanup-reentry-count", "hooks/workflow-state/inheritance/apply.js");
test("the upstream's three cleanup reentries are still counted (and held) after the inherit clear", () => {
  const up = seedUpstream("reentry-up", "complete");
  const { appendEvents } = F.mod("hooks/workflow-state/state-io/events");
  appendEvents(up, [1, 2, 3].map((i) => ({ kind: "step_reentry", step: "cleanup", cause: "reset",
    trigger_id: `reset:f3196-${i}`, provenance: "declared", origin: "fixture-3196" })), { origin: "fixture-3196" });
  const R = F.mod("hooks/workflow-state/reentry");
  assert.strictEqual(R.countReentries(F.raw(up).events, "cleanup"), 3, "control: the upstream counts three");
  const down = newSid("reentry-down");
  S.writeState(down, S.createInitialState(down, context(MAIN)));
  run("bin/workflow/adopt-session-state", ["--session", down, "--from", up]);
  assertPendingCleanup({ up, down });
  const events = F.raw(down).events;
  assert.ok(events.some((e) => e.kind === "step_annotations_cleared" && e.step === "cleanup" && e.origin === "session-inherit"),
    "control: the inherit clear of cleanup was written");
  assert.strictEqual(R.countReentries(events, "cleanup"), 3, "the count survives the inherit clear");
  assert.strictEqual(R.isReentryHeld(events, "cleanup"), true, "cleanup stays held");
});
caseEnd();

caseBegin("delivered-inherited-session-runs-worktree-end-before-session-close","hooks/workflow-state/inheritance/apply.js");
test("merge_to_main complete in an inherited session leads to /worktree-end before /session-close", () => {
  const { down } = adoptByCli("deliver", "complete");
  deliver(down);
  const got = nextStep(down);
  assert.deepStrictEqual([got.action, got.skill], ["invoke", "worktree-end"], got.out);
});

test("control: the same delivered session with a settled cleanup reaches /session-close", () => {
  const { down } = adoptByCli("deliver-control", "complete");
  deliver(down);
  F.pushStep(down, "cleanup", "complete");
  const got = nextStep(down);
  assert.deepStrictEqual([got.action, got.skill], ["invoke", "session-close"], got.out);
});
caseEnd();

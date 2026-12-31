"use strict";
// Tests: hooks/session-start.js, hooks/session-start-followup.js, hooks/session-start/state-setup.js, hooks/session-start/inherit-child.js, hooks/session-start/next-action.js, hooks/lib/main-worktree/fs-head.js, settings.json, hooks/session-start/input.js, hooks/session-start/inheritance-notice.js
// Tags: TL2, scope:issue-specific, issue-3380, session-start, inheritance, state-lock, hook-timeout, concurrency
// #3380: the first SessionStart hook always gives its guidance in time; the slow work runs in a second hook.
// TL3 gap (what this test does NOT catch):
// - that Claude Code runs both registered hooks and shows both outputs in this order
// - the inheritance of a real forked or resumed transcript
// Closest-to-action mitigation: tests/hooks/TL3-hook-session-start.sh registers both hooks for a live session.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3380-ss-"));
const F = require("./feature-3380-session-start-split/fixture");
after(async () => {
  await Promise.allSettled(F.started);
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});
const { FIRST, LATER } = F;
const HOST_LIMIT_MS = 5000;
const REPO = F.makeRepo(path.join(TMP, "repo"));
const world = () => F.world(TMP, REPO);
const logLines = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function assertGuidance(r, w, sid) {
  assert.ok(r.ms < HOST_LIMIT_MS, `the hook took ${Math.round(r.ms)} ms`);
  assert.strictEqual(r.lines[0], `Current workflow session_id: ${sid}`);
  assert.strictEqual(r.lines[1], `State file: ${F.statePath(w, sid)}`);
  assert.ok(r.ctx.includes("# Workflow status"), r.ctx.slice(0, 400));
}
const nextAction = (r) => (r.ctx.match(/^NEXT ACTION: (.*)$/m) || [])[1];
const NO_INIT = /\/(?:workflow-init|wf-init)\b/;

caseBegin("first-hook-starts-no-child-process", "hooks/session-start.js");
const QUIET = [
  ["startup", "startup", (w) => F.descendant(w, F.upstream(w))],
  ["/clear with a lineage", "clear", (w) => F.descendant(w, F.upstream(w))],
  ["resume with a state file", "resume", (w) => { const s = F.newSid(); F.P.seedState(s, { ctx: F.context(w) }); return s; }],
  ["a PM after compact", "compact", (w) => F.pmSession(w)],
];
for (const [name, source, seed] of QUIET) {
  test(`${name}: no child_process call`, () => {
    const w = world();
    const sid = seed(w);
    const log = path.join(w.base, "spawn.log");
    const r = F.run(w, FIRST, sid, source, { env: { TEST_NODE_SPAWN_LOG: log } });
    const rows = logLines(log);
    assert.ok(rows.some((x) => x.fn === "main"), "the recorder did not see the hook itself");
    assert.deepStrictEqual(rows.filter((x) => x.fn !== "main").map((x) => [x.fn, x.cmd, ...x.args].join(" ")), []);
    assertGuidance(r, w, sid);
    assert.strictEqual(F.raw(w, sid).upstream_session_id || null, null);
  });
}
caseEnd();

caseBegin("inheritance-ends-in-one-write", "hooks/session-start/state-setup.js");
test("inherited: every version of the state file on disk is the inherited one", () => {
  const w = world();
  const up = F.upstream(w);
  const sid = F.descendant(w, up);
  const log = path.join(w.base, "state.log");
  const r = F.run(w, FIRST, sid, "resume", { env: { F3380_STATE_LOG: log } });
  assertGuidance(r, w, sid);
  assert.ok(r.ctx.includes(`Inherited workflow steps from session ${up}`), r.ctx.slice(0, 600));
  const seen = logLines(log);
  assert.ok(seen.length > 0, "no state write was recorded");
  assert.deepStrictEqual([...new Set(seen)], [up]);
  assert.strictEqual(F.P.io().readState(sid).steps.research.status, "complete");
});
test("no session to inherit from: the initial state, with no inheritance line", () => {
  const w = world();
  const sid = F.newSid();
  const r = F.run(w, FIRST, sid, "resume");
  assertGuidance(r, w, sid);
  assert.strictEqual(F.raw(w, sid).upstream_session_id || null, null);
  assert.ok(!/Inherited workflow steps|\/resume-session|WARNING: workflow state/.test(r.ctx), r.ctx.slice(0, 600));
});
// A child that is cut off never names the session it was to inherit from; a child that gives up does.
for (const [name, env, named] of [
  ["the child runs out of time", { F3380_CHILD_SLEEP_MS: "20000" }, false],
  ["the state lock runs out of time", { F3380_APPLY: "timeout" }, true],
]) {
  test(`${name}: the initial state, and the way to resume by hand`, () => {
    const w = world();
    const up = F.upstream(w);
    const before = fs.readFileSync(F.statePath(w, up), "utf8");
    const sid = F.descendant(w, up);
    const r = F.run(w, FIRST, sid, "resume", { env });
    assertGuidance(r, w, sid);
    assert.ok(F.hasState(w, sid), "no initial state was written");
    assert.strictEqual(F.raw(w, sid).upstream_session_id || null, null);
    assert.ok(!r.ctx.includes("Inherited workflow steps"), r.ctx.slice(0, 600));
    assert.ok(r.ctx.includes(named ? `/resume-session --from ${up}.` : "/resume-session."), r.ctx.slice(0, 600));
    assert.strictEqual(fs.readFileSync(F.statePath(w, up), "utf8"), before);
  });
}
test("a broken upstream state: no state file, and the present warning", () => {
  const w = world();
  const sid = F.descendant(w, F.upstream(w));
  const r = F.run(w, FIRST, sid, "resume", { env: { F3380_APPLY: "broken" } });
  assertGuidance(r, w, sid);
  assert.ok(!F.hasState(w, sid), "a state file was left behind");
  assert.ok(r.ctx.includes("WARNING: workflow state file could NOT be created"), r.ctx.slice(0, 600));
  assert.ok(r.err.includes(`inheritance failed for ${sid}`), r.err);
});
test("the initial state cannot be written: no state file, and the present warning", () => {
  const w = world();
  const sid = F.newSid();
  const lock = F.LOCKS.state(w, sid);
  const r = F.run(w, FIRST, sid, "startup");
  assertGuidance(r, w, sid);
  assert.ok(!F.hasState(w, sid));
  assert.ok(fs.existsSync(lock), "the lock of a live holder was taken away");
  assert.ok(r.ctx.includes("WARNING: workflow state file could NOT be created"), r.ctx.slice(0, 600));
});
caseEnd();

caseBegin("guidance-in-time-under-held-locks", "hooks/session-start.js");
const HELD = [
  ["state", "fork", ["state"]],
  ["supervisor record", "fork", ["supervisor"]],
  ["reinject sidecar", "fork", ["reinject"]],
  ["PM continuation", "pm", ["continuation"]],
  ["every lock of an inheriting session", "fork", ["state", "supervisor", "reinject", "continuation"]],
  ["every lock of a PM session", "pm", ["state", "reinject", "continuation"]],
];
for (const [name, kind, locks] of HELD) {
  test(`${name}: held, after a slow inheritance child`, () => {
    const w = world();
    const sid = kind === "pm" ? F.pmSession(w) : F.descendant(w, F.upstream(w));
    const held = locks.map((l) => F.LOCKS[l](w, sid));
    const r = F.run(w, FIRST, sid, "resume", { env: { F3380_CHILD_SLEEP_MS: "1200" } });
    assertGuidance(r, w, sid);
    for (const p of held) assert.ok(fs.existsSync(p), `${path.basename(p)}: the holder lost its lock`);
    if (locks.includes("state") && kind === "fork") assert.ok(!F.hasState(w, sid), "written without the lock");
    if (locks.includes("continuation") && kind === "pm") {
      assert.ok(/pm-instructions" --timing session-start/.test(r.ctx), "the PM is not told where the full duties are");
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(F.control(w, sid, "pm-duties-continuation.json"), "utf8")).chunks, ["waiting-chunk"]);
    }
  });
}
test("a supervisor record that cannot be copied does not undo the inheritance", () => {
  const w = world();
  const up = F.upstream(w);
  const sid = F.descendant(w, up);
  F.LOCKS.supervisor(w, sid);
  F.run(w, FIRST, sid, "resume");
  assert.strictEqual(F.raw(w, sid).upstream_session_id, up);
  assert.ok(!fs.existsSync(F.control(w, sid, "supervisor-state.json")));
});
caseEnd();

caseBegin("followup-without-a-state-file", "hooks/session-start-followup.js");
for (const source of ["startup", "clear", "resume", "compact"]) {
  test(`${source}: no next action, no init advice, no state file`, () => {
    const w = world();
    const sid = F.newSid();
    const r = F.run(w, LATER, sid, source);
    assert.ok(r.ms < HOST_LIMIT_MS, `the hook took ${Math.round(r.ms)} ms`);
    assert.strictEqual(nextAction(r), undefined);
    assert.ok(!/RESUME HINT/.test(r.ctx) && !NO_INIT.test(r.ctx), r.ctx.slice(0, 600));
    assert.ok(!F.hasState(w, sid), "the second hook created a state");
  });
}
caseEnd();

caseBegin("hooks-in-any-order", "hooks/session-start-followup.js");
// The later one starts while the other runs; in "first, then second" it starts after the other ended.
const ORDERS = {
  "first, then second": async (go) => [await go(FIRST), await go(LATER)],
  "both at once": (go) => Promise.all([go(FIRST), go(LATER)]),
  "second, then first": async (go) => { const later = go(LATER); await new Promise((r) => setTimeout(r, 250)); return [await go(FIRST), await later]; },
};
for (const [order, play] of Object.entries(ORDERS)) {
  test(`${order}: one whole state, and a next action`, async () => {
    const w = world();
    const sid = F.newSid();
    const [first, later] = await play((rel) => F.start(w, rel, sid, "startup"));
    assertGuidance(first, w, sid);
    assert.strictEqual(nextAction(first), undefined, "the first hook still computes the next action");
    assert.ok(nextAction(later), later.ctx.slice(0, 600));
    assert.deepStrictEqual(fs.readdirSync(w.state).filter((n) => n.startsWith(sid) && !n.endsWith(".control")), [`${sid}.json`]);
    assert.strictEqual(F.P.io().readState(sid).session_id, sid);
  });
}
test("during a slow inheritance the second hook waits for the inherited state", async () => {
  const w = world();
  const up = F.upstream(w);
  const sid = F.descendant(w, up);
  const o = { env: { F3380_CHILD_SLEEP_MS: "700" } };
  const [, later] = await Promise.all([F.start(w, FIRST, sid, "resume", o), F.start(w, LATER, sid, "resume", o)]);
  assert.strictEqual(F.raw(w, sid).upstream_session_id, up);
  assert.ok(nextAction(later), later.ctx.slice(0, 600));
  assert.ok(!NO_INIT.test(later.ctx), later.ctx.slice(0, 600));
});
test("the second hook names a recent session on the same checkout; the first does not", () => {
  const w = world();
  const recent = F.upstream(w);
  const sid = F.newSid();
  const first = F.run(w, FIRST, sid, "startup");
  const later = F.run(w, LATER, sid, "startup");
  assert.ok(!first.ctx.includes(recent), first.ctx.slice(0, 600));
  assert.ok(later.ctx.includes(`--session ${sid} --from ${recent}`), later.ctx.slice(0, 600));
});
caseEnd();

caseBegin("branch-and-origin-from-git-files", "hooks/lib/main-worktree/fs-head.js");
const head = () => F.P.load("hooks/lib/main-worktree/fs-head.js");
const HEADS = [
  ["a normal checkout", (d) => F.makeRepo(d), F.BRANCH, F.ORIGIN],
  ["a directory below the checkout", (d) => { const sub = path.join(F.makeRepo(d), "a", "b"); fs.mkdirSync(sub, { recursive: true }); return sub; }, F.BRANCH, F.ORIGIN],
  ["a linked worktree", (d) => { F.git(F.makeRepo(d), "worktree", "add", "-q", "-b", "side/one", `${d}-wt`); return `${d}-wt`; }, "side/one", F.ORIGIN],
  ["a detached HEAD", (d) => { F.git(F.makeRepo(d), "checkout", "-q", "--detach"); return d; }, null, F.ORIGIN],
  ["a config with an include", (d) => { F.makeRepo(d); fs.appendFileSync(path.join(d, ".git", "config"), "[include]\n\tpath = other.cfg\n"); return d; }, F.BRANCH, null],
  ["no origin remote", (d) => { F.git(F.makeRepo(d), "remote", "remove", "origin"); return d; }, F.BRANCH, null],
  ["a directory that is no checkout", (d) => { fs.mkdirSync(d); return d; }, null, null],
  ["a directory that does not exist", (d) => d, null, null],
];
HEADS.forEach(([name, make, branch, origin], i) => {
  test(`${name}: branch ${branch}, origin ${origin}`, () => {
    const dir = make(path.join(TMP, `head${i}`));
    assert.deepStrictEqual([head().branchByFs(dir), head().originUrlByFs(dir)], [branch, origin]);
  });
});
for (const [name, args, want] of [
  ["linked worktree", ["-b", "side/hook"], "side/hook"],
  ["detached HEAD", ["--detach"], null],
]) {
  test(`${name}: the first hook records that branch`, () => {
    const w = world();
    const dir = path.join(w.base, "wt");
    F.git(REPO, "worktree", "add", "-q", ...args, dir);
    const sid = F.newSid();
    F.run(w, FIRST, sid, "startup", { cwd: dir });
    assert.strictEqual(F.P.io().readState(sid).session_start_context.git_branch, want);
  });
}
caseEnd();

caseBegin("both-hooks-registered", "settings.json");
test("the second hook is registered right after the first, for every source, with 5 s each", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  const rows = settings.hooks.SessionStart.flatMap((g) => g.hooks.map((h) => ({ matcher: g.matcher, timeout: h.timeout, file: (h.command.match(/hooks\/[\w./-]+\.js/) || [])[0] })));
  const at = rows.findIndex((r) => r.file === FIRST);
  assert.deepStrictEqual(rows.slice(at, at + 2), [FIRST, LATER].map((file) => ({ matcher: "", timeout: 5, file })));
});
caseEnd();

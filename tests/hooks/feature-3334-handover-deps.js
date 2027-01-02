"use strict";
// Tests: hooks/lib/session-handover/deps.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: the other handover tests replace every outside action. Here the table they replace is held against the real
// one, so that an action added to one side alone is seen, and stop / resume answer when there is no claude.
// TL3 gap: `claude stop` and `claude --resume` against a real background session.
// Closest-to-action mitigation: CLAUDE_BIN names a file that does not exist or this node, so no claude can be reached.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { F, world } = require("../bin/feature-3334-handover-stages/sim");
const { upstreamAt, untouched } = require("../bin/feature-3334-handover-inherit/states");

const { defaults } = F.load("hooks/lib/session-handover/deps.js");
const { resolveClaude } = F.load("bin/lib/session-spawn/launch.js");
const { childEnv } = F.load("bin/lib/session-spawn/env.js");
const { readWorkflowAbort } = F.load("hooks/workflow-state/workflow-abort.js");
const { isCurrentGeneration } = F.load("hooks/pm-session/scan.js");
const { isActivePm } = F.load("hooks/pm-session/schema.js");
const SAVED = ["CLAUDE_BIN", "WIP_STATE_SH", "GH_CONFIG_DIR", "GH_TOKEN", "GITHUB_TOKEN"].map((k) => [k, process.env[k]]);
after(() => {
  for (const [k, v] of SAVED) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  F.cleanup();
});
// Should any action reach gh, it has no account there and can write nothing.
process.env.GH_CONFIG_DIR = F.under("gh");
for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) delete process.env[k];

// useClaude(file): the program both actions would start from now on, checked before either is called.
function useClaude(file, want) {
  process.env.CLAUDE_BIN = file;
  for (const env of [process.env, childEnv(process.env)]) assert.strictEqual(resolveClaude(env), want);
}
const ASKED = { sessionId: F.nextSid(), prompt: "go on", cwd: F.REPO };

caseBegin("handover-deps", "hooks/lib/session-handover/deps.js");
test("the real actions and the replaced ones have the same names, and all are functions", () => {
  const real = defaults();
  const replaced = world().deps;
  assert.deepStrictEqual(Object.keys(real).sort(), Object.keys(replaced).sort());
  for (const [name, fn] of Object.entries(real)) assert.strictEqual(typeof fn, "function", name);
});
test("without claude both stop and resume say no-claude and start nothing", async () => {
  useClaude(path.join(F.TMP, "no-such-claude"), null);
  assert.deepStrictEqual(await defaults().stop("a0a0a0a0"), { ok: false, reason: "no-claude" });
  assert.deepStrictEqual(await defaults().resume(ASKED), { status: "failed", attachId: null, output: "no-claude" });
});
test("with a program to start, a failure has another reason", async () => {
  useClaude(process.execPath, process.execPath);
  assert.deepStrictEqual(await defaults().stop("a0a0a0a0"), { ok: false, reason: "stop-failed" });
  const r = await defaults().resume(Object.assign({}, ASKED, { cwd: F.under("no-repository") }));
  assert.deepStrictEqual(r, { status: "failed", attachId: null, output: "no-repository" });
});
caseEnd();

// The owner transfer below runs the real table. Every case asserts both sessions, so that `to` and `from` the wrong way
// round are seen.
const noted = (wt) => /^Session-ID: (\S+)$/m.exec(fs.readFileSync(path.join(wt, "WORKTREE_NOTES.md"), "utf8"))[1];
// worktreeOf(name, sid) -> a linked worktree at which the session works and whose notes name it.
function worktreeOf(name, sid) {
  const wt = F.P.fwd(path.join(F.TMP, name));
  F.git(F.REPO, "worktree", "add", "-q", "-b", name, wt);
  fs.writeFileSync(path.join(wt, "WORKTREE_NOTES.md"), `# Notes\nSession-ID: ${sid}\nBranch: x\n`);
  upstreamAt("docs", { sid, cwd: wt, worktree: wt });
  return wt;
}
// adopted(from, checkout) -> the sid of a session of that checkout that took over.
function adopted(from, checkout) {
  const to = F.nextSid();
  F.P.seedState(to, { ctx: { cwd: checkout } });
  const r = defaults().adopt({ to, from, checkout });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return to;
}

caseBegin("handover-deps-workflow-owner", "hooks/lib/session-handover/deps.js");
test("adopt gives the steps of `from` to `to`, and both then stand at the same step", () => {
  const from = upstreamAt("docs");
  const to = untouched();
  const { adopt, nextStep } = defaults();
  const before = nextStep({ sid: from });
  assert.strictEqual(before, "docs");
  assert.notStrictEqual(nextStep({ sid: to }), before);
  const r = adopt({ to, from, checkout: F.REPO });
  assert.deepStrictEqual([r.ok, r.granularity], [true, "full"], JSON.stringify(r));
  assert.deepStrictEqual([nextStep({ sid: to }), nextStep({ sid: from })], [before, before]);
  assert.deepStrictEqual([F.P.raw(to).upstream_session_id, F.P.raw(from).previous_session_ids || []], [from, []]);
});
test("abortUpstream ends the session that handed over and not the one that took over", () => {
  const from = upstreamAt("docs");
  const to = adopted(from, F.REPO);
  const bystander = upstreamAt("docs");
  assert.deepStrictEqual([from, to].map(readWorkflowAbort), [null, null]);
  for (let run = 1; run <= 2; run++) {
    assert.deepStrictEqual(defaults().abortUpstream({ to }), { ok: true }, `run ${run}`);
    assert.strictEqual(readWorkflowAbort(from).downstream_session_id, to);
    assert.deepStrictEqual([to, bystander].map(readWorkflowAbort), [null, null]);
  }
});
test("reassignNotes puts `to` on the line of its own checkout alone", () => {
  const [from, other] = [F.nextSid(), F.nextSid()];
  const wt = worktreeOf("deps-notes", from);
  const elsewhere = worktreeOf("deps-notes-other", other);
  const to = adopted(from, wt);
  assert.strictEqual(noted(wt), from);
  assert.deepStrictEqual(defaults().reassignNotes({ to: untouched(), checkout: wt }), { ok: true });
  assert.strictEqual(noted(wt), from, "a session that took nothing over does not take the line");
  for (const checkout of [wt, elsewhere]) assert.deepStrictEqual(defaults().reassignNotes({ to, checkout }), { ok: true });
  assert.deepStrictEqual([noted(wt), noted(elsewhere)], [to, other]);
});
caseEnd();

// The WIP record: one file per issue behind WIP_STATE_SH, in place of the script that writes to GitHub.
const WIP = F.under("wip");
const ISSUE = 41;
const WIP_STUB = F.P.fwd(path.join(F.TMP, "wip-state-stub.sh"));
fs.writeFileSync(WIP_STUB, `#!/usr/bin/env bash\nf="${WIP}/$2"\ncase "$1" in\n  holder) [ -f "$f" ] && cat "$f" ;;\n  set) [ -f "$f.locked" ] && exit 1; printf "%s" "$4" > "$f" ;;\nesac\nexit 0\n`);
process.env.WIP_STATE_SH = WIP_STUB;
const holder = () => fs.readFileSync(path.join(WIP, String(ISSUE)), "utf8");
// heldBy(sid, other): sid holds the issue, and the intents of both sessions name it.
function heldBy(sid, other) {
  fs.writeFileSync(path.join(WIP, String(ISSUE)), sid);
  for (const s of [sid, other]) fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${s}-intent.md`), `**Title:** fixture\n\n## Issues\n- #${ISSUE}\n`);
}

caseBegin("handover-deps-wip-owner", "hooks/lib/session-handover/deps.js");
test("retargetWip moves the record from `from` to `to`, and back with the two exchanged", () => {
  const [from, to] = [untouched(), untouched()];
  heldBy(from, to);
  const moved = { retargeted: [`#${ISSUE}`], unchanged: [], failed: [] };
  assert.deepStrictEqual(defaults().retargetWip({ to, from, cwd: F.REPO }), moved);
  assert.strictEqual(holder(), to);
  assert.deepStrictEqual(defaults().retargetWip({ to: from, from: to, cwd: F.REPO }), moved);
  assert.strictEqual(holder(), from);
});
test("retargetWip leaves a record that a third session holds", () => {
  const [from, to, third] = [untouched(), untouched(), untouched()];
  heldBy(third, to);
  assert.deepStrictEqual(defaults().retargetWip({ to, from, cwd: F.REPO }), { retargeted: [], unchanged: [`#${ISSUE}`], failed: [] });
  assert.strictEqual(holder(), third);
});
caseEnd();

const live = (sid) => isActivePm(F.P.raw(sid)) && isCurrentGeneration(sid);
let pms = 0;
// pmPair() -> a session with a PM of its own, and a new session that has done nothing yet.
function pmPair() {
  const from = F.nextSid();
  const id = `pm-deps${String(pms += 1).padStart(6, "0")}`;
  F.P.seedPm(from, F.P.pm({ id, name: `PM-deps${pms}`, current_since: F.iso(F.T0 - 60 * F.MIN) }), { ctx: { cwd: F.REPO } });
  return { from, to: untouched(), id };
}
const dutiesQueued = (sid) => fs.existsSync(F.P.fwd(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`, "pm-duties-continuation.json")));

caseBegin("handover-deps-pm-owner", "hooks/lib/session-handover/deps.js");
test("pmInherit makes `to` the live PM, and pmUndo with the two exchanged gives it back", () => {
  const { from, to, id } = pmPair();
  assert.deepStrictEqual([live(from), live(to)], [true, false]);
  assert.deepStrictEqual(defaults().pmInherit({ to, from, cwd: F.REPO }), { ok: true });
  assert.deepStrictEqual([live(from), live(to), F.P.readPm(to).id], [false, true, id]);
  assert.deepStrictEqual(defaults().pmUndo({ to: from, from: to }), { ok: true });
  assert.deepStrictEqual([live(from), live(to), F.P.readPm(from).id], [true, false, id]);
});
test("pmInherit from a session without a PM says so and changes neither", () => {
  const { from, to } = pmPair();
  assert.deepStrictEqual(defaults().pmInherit({ to: from, from: to, cwd: F.REPO }), { ok: false, error: "the session-upstream holds no PM" });
  assert.deepStrictEqual([live(from), live(to)], [true, false]);
});
test("pmTransfer gives `to` the WIP record and the PM duties", () => {
  const { from, to } = pmPair();
  heldBy(from, to);
  assert.strictEqual(defaults().pmInherit({ to, from, cwd: F.REPO }).ok, true);
  assert.deepStrictEqual(defaults().pmTransfer({ to, from, cwd: F.REPO }), { ok: true });
  assert.strictEqual(holder(), to);
  assert.deepStrictEqual([dutiesQueued(from), dutiesQueued(to)], [false, true]);
});
test("pmTransfer fails before the PM has moved, and when the WIP record cannot be written", () => {
  const { from, to } = pmPair();
  heldBy(from, to);
  assert.deepStrictEqual(defaults().pmTransfer({ to, from, cwd: F.REPO }), { ok: false });
  assert.deepStrictEqual([dutiesQueued(from), dutiesQueued(to)], [false, false]);
  heldBy(from, to);
  assert.strictEqual(defaults().pmInherit({ to, from, cwd: F.REPO }).ok, true);
  const lock = path.join(WIP, `${ISSUE}.locked`);
  fs.writeFileSync(lock, "");
  try { assert.deepStrictEqual(defaults().pmTransfer({ to, from, cwd: F.REPO }), { ok: false }); } finally { fs.rmSync(lock); }
  assert.strictEqual(holder(), from);
});
caseEnd();

#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/state-io/control-dir.js, bin/workflow-control-dir, bin/lib/session-control-file.js, bin/record-risk-signal, bin/worker-dispatch-payload, bin/worker-dispatch/control-file.js, bin/workflow/lib/workflow-init/checkpoint.js, hooks/lib/auto-record.js, hooks/lib/worktree-cleanup-marker.js, hooks/supervisor-off-proposal-shim.js
// Tags: TL2, scope:issue-specific, control-dir, fail-closed, issue-3380
// #3380: with the plans-dir migration gone, a control dir that cannot be resolved is an ordinary error, and a
// leftover plans-dir file is neither moved nor a reason to fail. The bash face is tests/bin/feature-2434-control-dir-form.sh.
// TL3 gap (what this test does NOT catch):
// - a control dir refused by a real Windows ACL (the refusal here is a regular file in its place)
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(SCRIPT_CHECKOUT_ROOT, "bin", "workflow-control-dir");
const NAME = "detail-plan-terminal.txt";

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ctl-dir-3380-"));
const STATE = path.join(TMP, "state");
const PLANS = path.join(TMP, "plans");
fs.mkdirSync(STATE);
fs.mkdirSync(PLANS);
process.env.WORKFLOW_STATE_DIR = STATE;
process.env.WORKFLOW_PLANS_DIR = PLANS;
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const CD = require("../../hooks/workflow-state/state-io/control-dir");

function cli(sid, extra) {
  const r = spawnSync(process.execPath, [CLI, "--session", sid, ...extra], { cwd: TMP, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

function occupy(sid) {
  const file = path.join(STATE, `${sid}.control`);
  fs.writeFileSync(file, "occupied\n");
  return file;
}

caseBegin("unresolvable-control-dir-throws", "hooks/workflow-state/state-io/control-dir.js");
for (const forWrite of [false, true]) {
  test(`a regular file in place of the control dir throws (forWrite=${forWrite}) and keeps its bytes`, () => {
    const sid = `20260601-12000${forWrite ? 1 : 0}`;
    const file = occupy(sid);
    assert.throws(() => CD.controlPath(sid, NAME, { forWrite }), Error);
    assert.throws(() => CD.sessionControlDir(sid, { forWrite }), Error);
    assert.equal(fs.readFileSync(file, "utf8"), "occupied\n");
  });
}
caseEnd();

caseBegin("legacy-plans-file-is-left-alone", "hooks/workflow-state/state-io/control-dir.js");
test("resolving with a leftover plans-dir file returns the path, moves nothing and records no migration", () => {
  const sid = "20260601-120010";
  const legacy = path.join(PLANS, `${sid}-${NAME}`);
  fs.writeFileSync(legacy, "legacy\n");
  assert.equal(CD.controlPath(sid, NAME, { forWrite: true }), path.join(STATE, `${sid}.control`, NAME));
  assert.equal(CD.sessionControlDir(sid, { forWrite: true }), path.join(STATE, `${sid}.control`));
  assert.equal(fs.readFileSync(legacy, "utf8"), "legacy\n");
  assert.deepEqual(fs.readdirSync(path.join(STATE, `${sid}.control`)), []);
  assert.deepEqual(fs.readdirSync(STATE).filter((n) => n.includes("migration")), []);
});
caseEnd();

caseBegin("cli-unresolvable-exits-1", "bin/workflow-control-dir");
for (const extra of [[], ["--for-write"], ["--file", NAME], ["--file", NAME, "--for-write"]]) {
  test(`the CLI exits 1 with no path on an occupied control dir: [${extra.join(" ")}]`, () => {
    const sid = `20260601-12002${extra.length}`;
    const file = occupy(sid);
    const r = cli(sid, extra);
    assert.equal(r.rc, 1, r.err);
    assert.equal(r.out, "");
    assert.notEqual(r.err, "");
    assert.equal(fs.readFileSync(file, "utf8"), "occupied\n");
  });
}
caseEnd();

// --- the callers of the resolver ---
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);

function run(rel, args, input) {
  const r = spawnSync(process.execPath, [path.join(SCRIPT_CHECKOUT_ROOT, ...rel.split("/")), ...args], {
    cwd: TMP, encoding: "utf8", timeout: 30000, input: input || "", env: { ...process.env, HOME, USERPROFILE: HOME },
  });
  return { rc: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

caseBegin("session-control-file-needs-a-session", "bin/lib/session-control-file.js");
test("no session ID throws and names --session; with one, the path is in that session's control dir", () => {
  const { resolveControlFile } = require("../../bin/lib/session-control-file");
  const name = "final-report-env.json";
  for (const sid of [undefined, null]) assert.throws(() => resolveControlFile({ sid, name }), /pass --session <sid>/);
  assert.equal(resolveControlFile({ sid: "20260601-120030", name }), path.join(STATE, "20260601-120030.control", name));
});
caseEnd();

caseBegin("signal-record-unresolvable-exits-1", "bin/record-risk-signal");
test("record-risk-signal exits 1 and reports no recorded signal", () => {
  const sid = "20260601-120031";
  const file = occupy(sid);
  const r = run("bin/record-risk-signal", ["--session", sid, "--planner", "outline", "--reason", "x"]);
  assert.equal(r.rc, 1, r.err);
  assert.equal(r.out, "");
  assert.match(r.err, /^record-risk-signal: /);
  assert.equal(fs.readFileSync(file, "utf8"), "occupied\n");
});
caseEnd();

caseBegin("worker-payload-unresolvable-keeps-the-draft", "bin/worker-dispatch-payload");
test("worker-dispatch-payload exits 1, publishes nothing and leaves the draft for a retry", () => {
  const sid = "20260601-120032";
  const draft = path.join(PLANS, `${sid}-worker-issue-close-finalize-1.draft.json`);
  const body = JSON.stringify({ phase: "initial", issue_number: 1 });
  fs.writeFileSync(draft, body);
  const file = occupy(sid);
  const args = ["--session", sid, "--worker", "issue-close-finalize", "--seq", "1", "--draft", draft];
  const refused = run("bin/worker-dispatch-payload", args);
  assert.equal(refused.rc, 1, refused.err);
  assert.equal(refused.out, "");
  assert.match(refused.err, /^worker-dispatch-payload: control-dir: /);
  assert.equal(fs.readFileSync(draft, "utf8"), body);
  // The same draft is accepted once the directory can be made, so the refusal above was the directory's.
  fs.rmSync(file);
  const accepted = run("bin/worker-dispatch-payload", args);
  assert.equal(accepted.rc, 0, accepted.err);
  assert.equal(fs.existsSync(draft), false);
});
caseEnd();

caseBegin("derived-control-file-accepts-only-its-own-path", "bin/worker-dispatch/control-file.js");
test("a payload may name only the derived file: the old plans-dir name and other paths are refused", () => {
  const { checkDerivedControlFile } = require("../../bin/worker-dispatch/control-file");
  const field = { control: "finalize-state-{root}.json" };
  const check = (value, sid) => checkDerivedControlFile(value, field, null, { session_id: sid, root_issue_number: 1 });
  const sid = "20260601-120033";
  const derived = check(undefined, sid).value;
  assert.equal(path.basename(derived), "finalize-state-1.json");
  assert.equal(path.basename(path.dirname(derived)), `${sid}.control`);
  assert.deepEqual(check(derived, sid), { value: derived });
  const others = [
    path.join(PLANS, `${sid}-finalize-state-1.json`), `${sid}-finalize-state-1.json`,
    path.join(path.dirname(derived), "finalize-state-2.json"), "", 1,
  ];
  for (const value of others) assert.match(check(value, sid).error || "", /must be omitted/, String(value));
  occupy("20260601-120034");
  assert.match(check(undefined, "20260601-120034").error || "", /^cannot be derived: /);
});
caseEnd();

caseBegin("checkpoint-reads-only-the-path-it-is-given", "bin/workflow/lib/workflow-init/checkpoint.js");
test("an old plans-dir checkpoint path is not found, though the control dir holds a checkpoint", () => {
  const CK = require("../../bin/workflow/lib/workflow-init/checkpoint");
  const sid = "20260601-120035";
  const real = CK.checkpointPath(sid);
  CK.writeCheckpoint(real, sid, "phase", "ask", CK.makeInitialState());
  assert.equal(CK.readCheckpoint(real).ok, true);
  assert.equal(CK.readCheckpoint(path.join(PLANS, `${sid}-wi-checkpoint.json`)).error, "not_found");
});
caseEnd();

caseBegin("verdict-breadcrumb-loses-only-the-pointer", "hooks/lib/auto-record.js");
test("a WARN verdict is still recorded, with no pointer", () => {
  const S = require("../../hooks/workflow-state/state-io");
  const { recordVerdictBreadcrumb } = require("../../hooks/lib/auto-record");
  const { readStateHandoff } = require("../../hooks/lib/state-handoff-record");
  const seed = (sid) => {
    S.writeState(sid, S.createInitialState(sid, { cwd: TMP, git_branch: "b", transcript_path: null }));
    S.markStep(sid, "workflow_init", "complete");
  };
  const pointers = (sid) => JSON.stringify(readStateHandoff(sid));
  const [bad, good] = ["20260601-120037", "20260601-120038"];
  seed(bad);
  seed(good);
  occupy(bad);
  assert.deepEqual(recordVerdictBreadcrumb(bad, "WARN", "x"), { written: true, reason: "written" });
  assert.deepEqual(recordVerdictBreadcrumb(good, "WARN", "x"), { written: true, reason: "written" });
  assert.match(pointers(bad), /"pointer":"-"/);
  assert.match(pointers(good), /"pointer":"[^"]*supervisor-state\.json"/);
});
caseEnd();

caseBegin("cleanup-marker-unresolvable", "hooks/lib/worktree-cleanup-marker.js");
test("the marker path is the plain path, and creating the marker reports the failure", () => {
  const M = require("../../hooks/lib/worktree-cleanup-marker");
  const sid = "20260601-120039";
  const file = occupy(sid);
  assert.equal(M.markerPathFor(sid), path.join(STATE, `${sid}.control`, "wt-cleanup-active"));
  assert.equal(M.createMarker(sid), false);
  assert.match(run("hooks/lib/worktree-cleanup-marker.js", ["create", sid]).out, /^cleanup marker create failed: /);
  assert.equal(fs.readFileSync(file, "utf8"), "occupied\n");
});
test("the CLI names a session ID it cannot use, and still exits 0", () => {
  const r = run("hooks/lib/worktree-cleanup-marker.js", ["create", "bad.sid"]);
  assert.deepEqual(r, { rc: 0, out: "", err: "cleanup-marker: invalid sid chars: bad.sid" });
});
caseEnd();

caseBegin("off-proposal-unreadable-supervisor-state", "hooks/supervisor-off-proposal-shim.js");
test("an OFF proposal is still refused, and the message says that the supervisor state could not be read", () => {
  const sid = "20260601-120040";
  occupy(sid);
  const command = 'echo "<<WORKFLOW_ENFORCE_WORKFLOW_OFF: [workflow-bug] cannot proceed>>"';
  const r = run("hooks/supervisor-off-proposal-shim.js", [], JSON.stringify({ tool_name: "Bash", session_id: sid, tool_input: { command } }));
  assert.equal(r.rc, 2, r.err);
  const answer = JSON.parse(r.out);
  assert.equal(answer.decision, "block");
  assert.match(answer.reason, /supervisor state could not be read/);
});
caseEnd();

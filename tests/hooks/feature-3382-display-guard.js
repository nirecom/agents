#!/usr/bin/env node
"use strict";
// Tests: hooks/stop-verbatim-display-guard.js, hooks/lib/stop-block-count.js
// Tags: TL2, hooks, stop-hook, verbatim-display, final-report, loop-prevention, scope:issue-specific, pwsh-not-required
// #3382: the display Stop hook asks for each unshown body once per turn, all of them in one block, and never
// blocks on what it cannot judge.
// TL3 gap (what this test does NOT catch):
// - the model printing the body after a live block, and the real shape of the block record in the transcript
// Closest-to-action mitigation: the hook runs as a child process on a Stop payload and a transcript file.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const OTHER = "test-notice";
const silent = (r, label) => {
  assert.strictEqual(r.rc, 0, `${label}: rc 0: ${r.err}`);
  assert.strictEqual(r.block, false, `${label}: no block: ${r.reason}`);
};
// registered(tag, bodies) — a session with one unshown entry per kind, then a line that shows none of them.
function registered(tag, bodies) {
  const sid = V.newSession(tag);
  for (const [kind, body] of Object.entries(bodies)) V.placeEntry(sid, kind, body);
  V.say(sid, "The close is done.");
  return sid;
}

caseBegin("display-guard-first-block", "hooks/stop-verbatim-display-guard.js");
test("an unshown body blocks the Stop with the body, one mark and the two exits; nothing registered stays silent", () => {
  const sid = registered("first", { [V.REPORT]: "## Final Report\n- alpha" });
  const r = V.stop(sid, V.DISPLAY);
  assert.strictEqual(r.block, true, `block: rc ${r.rc} ${r.out} ${r.err}`);
  assert.ok(r.reason.includes("## Final Report\n- alpha"), "the block carries the body");
  assert.strictEqual(V.marksIn(r.reason).length, 1, `one mark: ${r.reason}`);
  V.assertTwoExits(r.reason, "display block");
  silent(V.stop(registered("nothing", {}), V.DISPLAY), "nothing registered");
});
caseEnd();

caseBegin("display-guard-second-time-notice", "hooks/lib/stop-block-count.js");
test("the second Stop of the same turn lets go with a notice and a finding, in both feedback forms", () => {
  for (const form of ["attachment", "meta"]) {
    const sid = registered(`second-${form}`, { [V.REPORT]: "## Final Report\n- beta" });
    const first = V.stop(sid, V.DISPLAY);
    assert.strictEqual(first.block, true, `${form}: the first Stop blocks`);
    V.feedback(sid, first.reason, form);
    V.say(sid, "I think it is done.");
    const second = V.stop(sid, V.DISPLAY, { active: true });
    silent(second, `${form}: second Stop`);
    assert.ok(second.notice.length > 0, `${form}: a systemMessage notice: ${second.out}`);
    const kept = V.supervisor(sid).layer1.findings;
    assert.ok(kept.some((f) => /verbatim-display|display/.test(`${f.reporter} ${f.detail}`)), `${form}: a finding is recorded: ${JSON.stringify(kept)}`);
  }
});
caseEnd();

caseBegin("display-guard-new-turn-blocks-again", "hooks/lib/stop-block-count.js");
test("a block of an earlier turn does not count: a new user turn is asked again, active or not", () => {
  for (const active of [false, true]) {
    const sid = registered(`newturn-${active}`, { [V.REPORT]: "## Final Report\n- gamma" });
    V.feedback(sid, V.stop(sid, V.DISPLAY).reason);
    V.user(sid, "Go on.");
    V.say(sid, "Going on.");
    assert.strictEqual(V.stop(sid, V.DISPLAY, { active }).block, true, `stop_hook_active=${active}: asked again`);
  }
});
caseEnd();

caseBegin("display-guard-one-block-for-many", "hooks/stop-verbatim-display-guard.js");
test("several unshown bodies come in one block with one mark each", () => {
  const bodies = { [V.REPORT]: "## Final Report\n- many", [V.FINDINGS]: "[EM Supervisor] many", [OTHER]: "A third text." };
  const r = V.stop(registered("many", bodies), V.DISPLAY);
  assert.strictEqual(r.block, true, "block");
  assert.strictEqual(r.out.trim().split("\n").length, 1, `one JSON line: ${r.out}`);
  for (const [kind, body] of Object.entries(bodies)) assert.ok(r.reason.includes(body), `${kind}: body in the block`);
  assert.strictEqual(new Set(V.marksIn(r.reason)).size, 3, `three marks: ${V.marksIn(r.reason)}`);
});
caseEnd();

caseBegin("display-guard-counts-per-body", "hooks/lib/stop-block-count.js");
test("a body registered after the first block is asked for alone", () => {
  const sid = registered("later", { [V.REPORT]: "## Final Report\n- earlier" });
  V.feedback(sid, V.stop(sid, V.DISPLAY).reason);
  V.placeEntry(sid, V.FINDINGS, "[EM Supervisor] added later");
  V.say(sid, "Still nothing printed.");
  const r = V.stop(sid, V.DISPLAY, { active: true });
  assert.strictEqual(r.block, true, `the added body is asked for: ${r.out}`);
  assert.ok(r.reason.includes("[EM Supervisor] added later"), "the added body is in the block");
  assert.ok(!r.reason.includes("- earlier"), "the body already asked for is not");
  assert.strictEqual(V.marksIn(r.reason).length, 1, "only the added body is marked");
});
caseEnd();

caseBegin("display-guard-unjudgeable-passes", "hooks/stop-verbatim-display-guard.js");
test("undecidable and unreadable registrations never block", () => {
  const missing = registered("undecidable", { [V.REPORT]: "## Final Report\n- delta" });
  fs.rmSync(V.transcriptPath(missing));
  silent(V.stop(missing, V.DISPLAY), "transcript missing");
  const active = registered("undecidable-active", { [V.REPORT]: "## Final Report\n- delta" });
  fs.rmSync(V.transcriptPath(active));
  silent(V.stop(active, V.DISPLAY, { active: true }), "transcript missing, active");
  const broken = V.newSession("unreadable");
  V.writeRegistry(broken, V.REPORT, "{ not json");
  V.say(broken, "The close is done.");
  silent(V.stop(broken, V.DISPLAY), "broken registration");
});
caseEnd();

caseBegin("display-guard-reads-the-flushed-final-text", "hooks/stop-verbatim-display-guard.js");
test("the body as the last flushed text passes; another last text blocks; a final text that never lands passes", () => {
  const sid = V.newSession("final-text");
  V.placeNote(sid, "A fixture note.");
  V.say(sid, "A fixture note.");
  silent(V.stop(sid, V.DISPLAY), "the body is the final text");
  const other = V.newSession("final-text-other");
  V.placeNote(other, "A fixture note.");
  V.say(other, "All done.");
  assert.strictEqual(V.stop(other, V.DISPLAY).block, true, "a final text without the body blocks");
  silent(V.stop(other, V.DISPLAY, { input: { last_assistant_message: "Never flushed." } }), "undecidable");
});
caseEnd();

caseBegin("display-guard-large-stdin", "hooks/stop-verbatim-display-guard.js");
test("the session id past the first read chunk is still read, through a node pipe and a bash pipe", () => {
  for (const size of [5000, 70000]) {
    const sid = registered(`large-${size}`, { [V.REPORT]: "## Final Report\n- large" });
    const payload = JSON.stringify({ padding: "p".repeat(size), session_id: sid, hook_event_name: "Stop",
      stop_hook_active: false, transcript_path: V.transcriptPath(sid), last_assistant_message: "The close is done." });
    const file = V.controlFile(sid, "large-payload.json");
    fs.writeFileSync(file, payload);
    const hook = path.join(V.F.ROOT, V.DISPLAY);
    const piped = spawnSync("bash", ["-c", 'cat "$1" | node "$2"', "_", V.F.fwd(file), V.F.fwd(hook)],
      { cwd: V.base().cwd, env: V.childEnv(), encoding: "utf8", timeout: 60000 });
    for (const [route, out, err] of [["node", ...Object.values(V.run(V.DISPLAY, [], { input: payload })).slice(1)], ["bash", piped.stdout, piped.stderr]]) {
      assert.match(out, /"decision":\s*"block"/, `${size}/${route}: ${err}`);
      assert.doesNotMatch(err, /stdin (json-invalid|read-error)/, `${size}/${route}`);
    }
  }
});
caseEnd();

caseBegin("display-guard-malformed-session-id", "hooks/stop-verbatim-display-guard.js");
test("a session id that is a path passes without a decision", () => {
  const r = V.run(V.DISPLAY, [], { input: JSON.stringify({ stop_hook_active: false, session_id: "../../etc/passwd", transcript_path: "" }) });
  assert.strictEqual(r.rc, 0, r.err);
  assert.doesNotMatch(r.out + r.err, /"decision"/);
});
caseEnd();

caseBegin("display-guard-yields-to-approval", "hooks/stop-verbatim-display-guard.js");
test("the hook says nothing while a plan approval is awaited, and asks once the approval is given", () => {
  const ROWS = [["display", "The work goes on.", (r) => r.reason.includes("## Final Report\n- zeta")],
    ["resume", "## Final Report\n- zeta", (r) => /\[stop-block:display-resume:/.test(r.reason)]];
  for (const [name, said, asks] of ROWS) {
    const { sid, env } = V.awaitApproval(`await-${name}`);
    V.placeEntry(sid, V.REPORT, "## Final Report\n- zeta");
    V.say(sid, said);
    assert.strictEqual(V.yieldsToApproval(sid, env), true, `${name}: fixture: the approval is awaited`);
    const during = V.stop(sid, V.DISPLAY, { env });
    silent(during, `${name}: approval awaited`);
    assert.strictEqual(during.notice + during.context, "", `${name}: no notice either`);
    V.approve(sid);
    assert.strictEqual(V.yieldsToApproval(sid, env), false, `${name}: fixture: the approval is given`);
    const r = V.stop(sid, V.DISPLAY, { active: true, env });
    assert.ok(r.block && asks(r), `${name}: asked for afterwards: ${r.out} ${r.err}`);
    assert.strictEqual(r.out.trim().split("\n").length, 1, `${name}: one block`);
    assert.strictEqual(V.marksIn(r.reason).length, 1, `${name}: one mark`);
  }
});
caseEnd();

caseBegin("display-guard-off-and-aborted", "hooks/stop-verbatim-display-guard.js");
test("WORKFLOW_OFF and an aborted workflow silence the hook; a next-step pause does not", () => {
  for (const [name, act] of [["off", V.workflowOff], ["aborted", V.abort]]) {
    const sid = registered(name, { [V.REPORT]: "## Final Report\n- epsilon" });
    act(sid);
    silent(V.stop(sid, V.DISPLAY), name);
  }
  const sid = registered("paused", { [V.REPORT]: "## Final Report\n- epsilon" });
  fs.writeFileSync(`${process.env.WORKFLOW_STATE_DIR}/${sid}.next-step-paused`, "pause");
  assert.strictEqual(V.stop(sid, V.DISPLAY).block, true, "a paused session is still asked");
});
caseEnd();

#!/usr/bin/env node
"use strict";
// Tests: hooks/stop-ranked-blockers.js, hooks/lib/stop-block-priority.js, settings.json
// Tags: TL2, hooks, stop-hook, supervisor-guard, verbatim-display, block-priority, scope:issue-specific, pwsh-not-required
// #3382: one process runs the supervisor guard and then the display guard, so a Stop gives at most one of their
// blocks, and a guard that fails never hides the other.
// TL3 gap (what this test does NOT catch):
// - Claude Code running this entry in parallel with the other registered Stop hooks
// Closest-to-action mitigation: the entry and both guards run as real child processes; only a failing guard is
// simulated, by a preload that acts when that guard is the program.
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

const PRELOAD = path.join(V.base().cwd, "fail-guard.js");
fs.writeFileSync(PRELOAD, `"use strict";
const program = require("path").basename(process.argv[1] || "");
const mode = program === process.env.T3382_GUARD ? process.env.T3382_MODE : "";
if (mode === "crash") { process.stderr.write("simulated crash"); process.exit(1); }
if (mode === "hang") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
if (mode === "warn") {
  process.stdout.write(JSON.stringify({ systemMessage: "[EM Supervisor] warning line",
    hookSpecificOutput: { hookEventName: "Stop", additionalContext: "supervisor context line" } }) + "\\n");
  process.exit(0);
}
if (mode === "warn-top") {
  process.stdout.write(JSON.stringify({ systemMessage: "[EM Supervisor] warning line", additionalContext: "supervisor context line" }) + "\\n");
  process.exit(0);
}
`);
const failing = (guard, mode) => ({ NODE_OPTIONS: `--require "${V.F.fwd(PRELOAD)}"`, T3382_GUARD: guard, T3382_MODE: mode });

const BODY = "## Final Report\n- ranked";
// scene(tag, {review, shown}) — a registered report, shown or not, with a supervisor review requested or not.
function scene(tag, { review = false, shown = false } = {}) {
  const sid = V.newSession(tag);
  V.placeEntry(sid, V.REPORT, BODY);
  if (review) V.patchSupervisor(sid, { alert: { alert_phase: "pending", alert_armed_at: V.now() } });
  if (shown) V.say(sid, BODY);
  V.call(sid, "ls");
  V.say(sid, "The step is done.");
  return sid;
}
const asksDisplay = (r) => r.block && r.reason.includes(BODY) && V.marksIn(r.reason).length === 1;
const asksResume = (r) => r.block && /\[stop-block:display-resume:/.test(r.reason);

caseBegin("ranked-supervisor-first", "hooks/stop-ranked-blockers.js");
test("a requested review wins over the display and over the resume; the next Stop asks for them", () => {
  for (const [name, shown, asks] of [["display", false, asksDisplay], ["resume", true, asksResume]]) {
    const sid = scene(`rank-${name}`, { review: true, shown });
    const direct = V.stop(scene(`direct-${name}`, { review: true, shown }), "hooks/supervisor-guard.js");
    assert.strictEqual(direct.block, true, `${name}: fixture: the review blocks on its own: ${direct.out}`);
    const first = V.stop(sid, V.RANKED);
    assert.strictEqual(first.rc, direct.rc, `${name}: the supervisor exit code is passed through`);
    assert.strictEqual(first.block, true, `${name}: the first Stop blocks: ${first.out} ${first.err}`);
    assert.match(first.reason, /EM Supervisor/, `${name}: the block is the supervisor's`);
    assert.strictEqual(V.marksIn(first.reason).length, 0, `${name}: nothing of the display guard is in it`);
    assert.strictEqual(first.out.trim().split("\n").length, 1, `${name}: one JSON line`);
    V.feedback(sid, first.reason);
    V.say(sid, "The review runs.");
    const second = V.stop(sid, V.RANKED, { active: true });
    assert.ok(asks(second), `${name}: the next Stop asks for it: ${second.out} ${second.err}`);
  }
});
caseEnd();

caseBegin("ranked-display-when-supervisor-has-none", "hooks/stop-ranked-blockers.js");
test("a supervisor guard that does not block, crashes, or hangs leaves the display guard working", () => {
  for (const mode of ["quiet", "crash", "hang"]) {
    const r = V.stop(scene(`sup-${mode}`), V.RANKED, { env: mode === "quiet" ? {} : failing("supervisor-guard.js", mode) });
    assert.ok(asksDisplay(r), `supervisor ${mode}: the display is asked for: rc ${r.rc} ${r.out} ${r.err}`);
  }
});
caseEnd();

caseBegin("ranked-warning-kept", "hooks/stop-ranked-blockers.js");
test("a supervisor warning stays next to the display block, in the same JSON", () => {
  for (const mode of ["warn", "warn-top"]) {
    const r = V.stop(scene(mode), V.RANKED, { env: failing("supervisor-guard.js", mode) });
    assert.ok(asksDisplay(r), `${mode}: the display is asked for: ${r.out} ${r.err}`);
    assert.match(r.notice, /\[EM Supervisor\] warning line/, `${mode}: systemMessage kept`);
    assert.match(r.context, /supervisor context line/, `${mode}: additionalContext reaches the model`);
  }
});
test("a supervisor warning is passed on when nothing is owed", () => {
  for (const mode of ["warn", "warn-top"]) {
    const sid = V.newSession(`only-${mode}`);
    V.say(sid, "The step is done.");
    const r = V.stop(sid, V.RANKED, { env: failing("supervisor-guard.js", mode) });
    assert.strictEqual(r.block, false, `${mode}: no block: ${r.out} ${r.err}`);
    assert.match(r.notice, /\[EM Supervisor\] warning line/, `${mode}: systemMessage kept`);
    assert.match(r.context, /supervisor context line/, `${mode}: additionalContext reaches the model`);
  }
});
caseEnd();

caseBegin("ranked-large-stdin", "hooks/stop-ranked-blockers.js");
test("a session_id at the end of a large payload still reaches both guards, from a node and from a bash pipe", () => {
  const hook = V.F.fwd(path.join(V.F.ROOT, V.RANKED));
  for (const size of [5000, 70000, 300000]) {
    const sid = scene(`large-${size}`);
    const long = "x".repeat(size);
    V.say(sid, long);
    const input = JSON.stringify({ last_assistant_message: long, hook_event_name: "Stop", stop_hook_active: false,
      cwd: V.base().cwd, transcript_path: V.transcriptPath(sid), session_id: sid });
    const file = path.join(V.base().cwd, `payload-${size}.json`);
    fs.writeFileSync(file, input);
    const shell = spawnSync("bash", ["-c", 'cat "$1" | node "$2"', "_", V.F.fwd(file), hook],
      { cwd: V.base().cwd, env: V.childEnv(), encoding: "utf8", timeout: 60000 });
    for (const [pipe, out] of [["node", V.run(V.RANKED, [], { input }).out], ["bash", shell.stdout]]) {
      const json = JSON.parse(out.trim() || "{}");
      assert.ok(json.decision === "block" && json.reason.includes(BODY), `${size} bytes, ${pipe}: the display is asked for: ${out} ${shell.stderr}`);
    }
  }
});
caseEnd();

caseBegin("ranked-broken-display-guard", "hooks/stop-ranked-blockers.js");
test("a display guard that crashes hides no supervisor block and makes no block of its own", () => {
  const env = failing("stop-verbatim-display-guard.js", "crash");
  const r = V.stop(scene("disp-crash", { review: true }), V.RANKED, { env });
  assert.strictEqual(r.block, true, `the supervisor block remains: ${r.out} ${r.err}`);
  assert.match(r.reason, /EM Supervisor/);
  const quiet = V.stop(scene("disp-crash-quiet"), V.RANKED, { env });
  assert.strictEqual(quiet.block, false, `no block without a review: ${quiet.out}`);
});
caseEnd();

caseBegin("ranked-registered-in-settings", "settings.json");
test("Stop registers the ranked entry once, and neither guard next to it", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(V.F.ROOT, "settings.json"), "utf8"));
  const hooks = settings.hooks.Stop.flatMap((group) => group.hooks);
  assert.deepStrictEqual(hooks.filter((h) => h.command.includes("stop-ranked-blockers.js")),
    [{ type: "command", command: 'node "$AGENTS_MAIN_ROOT/hooks/stop-ranked-blockers.js"', timeout: 15 }]);
  for (const guard of ["supervisor-guard.js", "stop-verbatim-display-guard.js", "stop-final-report-guard.js"]) {
    assert.ok(!hooks.some((h) => h.command.includes(guard)), `${guard} is not registered on its own`);
  }
});
caseEnd();

caseBegin("ranked-priority-order", "hooks/lib/stop-block-priority.js");
test("the priority list ranks the display guard between the supervisor and the premature-stop guard", () => {
  const { STOP_BLOCK_PRIORITY } = V.F.mod("hooks/lib/stop-block-priority.js");
  assert.deepStrictEqual([...STOP_BLOCK_PRIORITY],
    ["confirm-plan-guard", "supervisor-guard", "verbatim-display-guard", "premature-stop-guard", "jev-stop-consult"]);
});
test("yieldsToVerbatimDisplay holds only while a body or a resume is owed", () => {
  const yields = V.F.need("hooks/lib/stop-block-priority.js", "yieldsToVerbatimDisplay");
  const input = (sid) => ({ session_id: sid, transcript_path: V.transcriptPath(sid), stop_hook_active: false });
  const none = V.newSession("yield-none");
  V.say(none, "The step is done.");
  const closed = V.newSession("yield-closed", { from: null });
  V.placeEntry(closed, V.REPORT, BODY);
  V.say(closed, BODY);
  const ROWS = [["unshown", scene("yield-unshown"), true], ["resume owed", scene("yield-resume", { shown: true }), true],
    ["nothing registered", none, false], ["shown and closed", closed, false]];
  for (const [name, sid, want] of ROWS) assert.strictEqual(yields(sid, input(sid)), want, name);
});
caseEnd();

"use strict";
// Private cases of tests/hooks/feature-2698-c4-user-dialog-exemption.js.
// #3382: at the closing gate C4 lets the session stop only while every pending supervisor review is running.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../../lib/harness");
const V = require("../../lib/verbatim-display-fixture");

const PENDING = {
  alert: (at) => ({ alert_phase: "pending", alert_armed_at: at }),
  audit: (at) => ({ audit_phase: "pending", audit_armed_at: at }),
};
// closing(tag, {pending, auditFields, running, broken, from}) — a session at the closing gate, its turn holding the launches.
function closing(tag, { pending = [], auditFields, running = [], broken = false, from } = {}) {
  const sid = V.newSession(tag, from === undefined ? {} : { from });
  if (pending.length) {
    const at = V.now();
    V.patchSupervisor(sid, Object.fromEntries(pending.map((k) => [k, PENDING[k](at)])));
    if (auditFields) V.patchSupervisor(sid, { audit: auditFields });
  }
  V.call(sid, "ls");
  for (const type of running) V.launch(sid, type);
  if (broken) V.breakSupervisor(sid);
  V.say(sid, "The review is in progress.");
  return sid;
}
const names = (reason, type) => new RegExp(`(?<![\\w/-])${type}(?![\\w/-])`).test(reason);
const { alert: ALERT, audit: AUDIT } = V.PRINTED;
const ROWS = [
  { name: "no review pending", block: true, not: [AUDIT] },
  { name: "alert pending, nothing running", pending: ["alert"], block: true, names: [ALERT], not: [AUDIT] },
  { name: "audit pending, nothing running", pending: ["audit"], block: true, names: [AUDIT] },
  { name: "both pending, nothing running", pending: ["alert", "audit"], block: true, names: [ALERT, AUDIT] },
  { name: "audit pending, only the alert review running", pending: ["audit"], running: [ALERT], block: true, names: [AUDIT] },
  { name: "both pending, only the alert review running", pending: ["alert", "audit"], running: [ALERT], block: true, names: [AUDIT] },
  { name: "alert pending, only an unrelated task running", pending: ["alert"], running: ["Explore"], block: true, names: [ALERT] },
  { name: "broken supervisor state", broken: true, block: true, names: [ALERT] },
  { name: "alert pending and running", pending: ["alert"], running: [ALERT], block: false },
  { name: "both pending and running", pending: ["alert", "audit"], running: [ALERT, AUDIT], block: false },
  { name: "audit in_progress, nothing running", pending: ["audit"], auditFields: { audit_phase: "in_progress" }, block: true, names: [AUDIT] },
  { name: "audit in_progress and running", pending: ["audit"], auditFields: { audit_phase: "in_progress" }, running: [AUDIT], block: false },
];

caseBegin("c4-close-lane-supervisor-state", "hooks/stop-premature-stop-guard.js");
for (const row of ROWS) {
  test(`closing gate, ${row.name}: ${row.block ? "block" : "pass"}`, () => {
    const sid = closing("lane", row);
    const r = V.stop(sid, V.PREMATURE);
    assert.strictEqual(r.block, row.block, `rc ${r.rc} ${r.out} ${r.err}`);
    assert.strictEqual(r.rc, row.block ? 2 : 0, `exit: ${r.err}`);
    if (!row.block) return;
    assert.match(r.reason, /\/session-close/, "names the way to go on");
    for (const type of row.names || []) assert.ok(names(r.reason, type), `names ${type}: ${r.reason}`);
    for (const type of row.not || []) assert.ok(!names(r.reason, type), `does not name ${type}: ${r.reason}`);
    V.assertTwoExits(r.reason, row.name);
  });
}
test("a review launched before the review was armed does not count as running", () => {
  const sid = V.newSession("lane-old");
  V.launch(sid, ALERT);
  V.patchSupervisor(sid, { alert: PENDING.alert(V.now()) });
  V.call(sid, "ls");
  V.say(sid, "The review is in progress.");
  const r = V.stop(sid, V.PREMATURE);
  assert.ok(r.block && names(r.reason, ALERT), `asks for the review: rc ${r.rc} ${r.out} ${r.err}`);
});
const PHASES = ["pending", "in_progress"];
const armedRun = (phase) => ({ audit_phase: phase, audit_run_id: "run-0042", audit_cause: "lane-cause", pending_sub_checks: ["scope", "claims"] });
test("the launch note gives the audit its trigger, run id and sub-checks, each as a whole line", () => {
  for (const phase of PHASES) {
    const idle = V.stop(closing("lane-note", { pending: ["audit"], auditFields: armedRun(phase) }), V.PREMATURE);
    const got = idle.reason.split(/\r?\n/);
    for (const line of ["Trigger: lane-cause", "Audit run ID: run-0042", "Sub-checks: scope,claims"]) {
      assert.ok(got.includes(line), `${phase}: "${line}" is a line of the note: ${idle.reason}`);
    }
  }
});
test("the launch note leaves out the lines of an audit that is already running", () => {
  for (const phase of PHASES) {
    const running = V.stop(closing("lane-note-run", { pending: ["alert", "audit"], auditFields: armedRun(phase), running: [AUDIT] }), V.PREMATURE);
    assert.ok(running.block && names(running.reason, ALERT), `${phase}: the alert review is asked for: ${running.out}`);
    assert.ok(!running.reason.includes("run-0042"), `${phase}: a running audit is not launched again: ${running.reason}`);
  }
});
test("a review stopped with TaskStop is not running any more; a refused TaskStop leaves it running", () => {
  for (const [kind, type] of [["alert", ALERT], ["audit", AUDIT]]) {
    for (const [result, block] of [["ok", true], ["exit1", false]]) {
      const sid = closing(`lane-stop-${kind}`, { pending: [kind], running: [type] });
      const launched = fs.readFileSync(V.transcriptPath(sid), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).toolUseResult).find((t) => t && t.agentId);
      const id = `toolu_stop_${kind}_${result}`;
      V.assistant(sid, [{ type: "tool_use", id, name: "TaskStop", input: { task_id: launched.agentId } }]);
      V.answer(sid, id, result);
      V.say(sid, "The review is in progress.");
      const r = V.stop(sid, V.PREMATURE);
      assert.strictEqual(r.block, block, `${kind}, TaskStop ${result}: rc ${r.rc} ${r.out} ${r.err}`);
      if (block) assert.ok(names(r.reason, type), `${kind}: asks for the review again: ${r.reason}`);
    }
  }
});
caseEnd();

caseBegin("c4-close-lane-unreadable-registration", "hooks/stop-premature-stop-guard.js");
const BROKEN = "{ not json";
test("an unreadable registration does not hold a session whose marks are done", () => {
  const sid = closing("lane-done", { from: null });
  V.writeRegistry(sid, V.REPORT, BROKEN);
  const r = V.stop(sid, V.PREMATURE);
  assert.deepStrictEqual([r.rc, r.block], [0, false], `${r.out} ${r.err}`);
});
test("with the marks open an unreadable registration blocks as if nothing were registered", () => {
  const reasons = ["none", "unreadable"].map((state) => {
    const sid = closing(`lane-${state}`);
    if (state === "unreadable") V.writeRegistry(sid, V.REPORT, BROKEN);
    const r = V.stop(sid, V.PREMATURE);
    assert.ok(r.block, `${state}: blocks: rc ${r.rc} ${r.out} ${r.err}`);
    assert.match(r.reason, /\/session-close/, `${state}: names the way to go on`);
    if (state === "unreadable") assert.strictEqual(fs.readFileSync(V.registryPath(sid, V.REPORT), "utf8"), BROKEN, "the registration is left as it is");
    return r.reason.replaceAll(sid, "<sid>");
  });
  assert.strictEqual(reasons[1], reasons[0], "the same words");
});
caseEnd();

"use strict";
// Tests: bin/lib/session-spawn/handover.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: the launch of a session-downstream takes everything from its ticket, and nothing is launched from a bad one.
// TL3 gap: the launch itself (`claude --bg`), which a refusal never reaches.
// Closest-to-action mitigation: real ticket, state and launch record files, read by the real launcher module.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");

const { P } = F;
const { handoverOf } = F.load("bin/lib/session-spawn/handover.js");
after(F.cleanup);

const LAUNCH = P.uuid(0xaaaa);
const at = (ticketId, kind = "workflow") => handoverOf({ kind, handover: { ticketId } });
// ticketOf(sid, over, o) -> the id of a ticket issued now whose session-upstream is sid.
const ticketOf = (sid, over = {}, o = {}) => F.putTicket(Object.assign({}, over, { upstream: Object.assign({ sid }, over.upstream) }), Object.assign({ issuedAt: Date.now() }, o)).ticket_id;
const workflow = () => F.workflowAt("docs");
function pmSession(id) {
  const sid = F.nextSid();
  P.seedPm(sid, P.pm({ id, name: "Spawn" }), {});
  return sid;
}
// assertRefused(r, reason, name) -> the lines told to the caller; nothing to launch with may be left in the answer.
function assertRefused(r, reason, name) {
  assert.deepStrictEqual([r.ok, r.reason, r.parsed], [false, reason, undefined], `${name}: ${JSON.stringify(r)}`);
  assert.ok(r.exitCode > 0, name);
  assert.ok(r.lines.join("").trim(), name);
  return r.lines.join("\n");
}

caseBegin("handover-of", "bin/lib/session-spawn/handover.js");
test("a good ticket gives the launch of either kind, with the session and the ticket it names", () => {
  for (const [kind, sid] of [["workflow", workflow()], ["pm", pmSession("pm-spawn-good")]]) {
    const id = ticketOf(sid, { session_type: kind });
    const r = at(id, kind);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual([r.parsed.kind, r.parsed.localLlm, r.parsed.handover], [kind, false, { fromSid: sid, ticketId: id }]);
  }
});
test("a ticket that cannot be used is refused, each for its own reason", () => {
  const sid = workflow();
  const broken = ticketOf(sid);
  fs.writeFileSync(F.ticketFile(broken), "{");
  const rows = {
    cancelled: ticketOf(sid, { status: "cancelled" }), established: ticketOf(sid, { status: "established" }),
    expired: ticketOf(sid, {}, { issuedAt: Date.now() - 10 * F.MIN }), broken,
  };
  const told = Object.entries(rows).map(([name, id]) => assertRefused(at(id), "handover-ticket", name));
  assert.strictEqual(new Set(told).size, told.length, told.join("\n"));
  for (const id of [P.uuid(0xdead), "../x", "", undefined]) assertRefused(at(id), "handover-ticket", String(id));
  assertRefused(handoverOf({ kind: "workflow" }), "handover-ticket", "no handover");
});
test("a ticket of the other kind is refused both ways", () => {
  assertRefused(at(ticketOf(workflow()), "pm"), "handover-ticket", "a workflow ticket for a PM");
  assertRefused(at(ticketOf(pmSession("pm-spawn-kind"), { session_type: "pm" })), "handover-ticket", "a PM ticket for a workflow");
});
test("a session-upstream without a usable state is refused", () => {
  const broken = workflow();
  const id = ticketOf(broken);
  assert.strictEqual(at(id).ok, true);
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${broken}.json`), "{");
  assertRefused(at(id), "handover-ticket", "broken state");
  assertRefused(at(ticketOf(F.nextSid())), "handover-ticket", "no state");
  assertRefused(at(ticketOf(workflow(), { session_type: "pm" }), "pm"), "handover-ticket", "a PM ticket of a session that is no PM");
});
test("a launch record that cannot be read is refused; a readable one says whether a gateway was used", () => {
  const launchedBy = (launch_id) => at(ticketOf(workflow(), { upstream: { launch_id } }));
  assertRefused(launchedBy(LAUNCH), "handover-launch-record", "missing");
  for (const [env, want] of [[{}, false], [{ ANTHROPIC_BASE_URL: "http://gateway.example.com" }, true]]) {
    F.putLaunch(LAUNCH, "a0a0a0a0", env);
    const r = launchedBy(LAUNCH);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.parsed.localLlm, want);
  }
  fs.writeFileSync(F.spawnFile(LAUNCH, ".settings.json"), "{");
  assertRefused(launchedBy(LAUNCH), "handover-launch-record", "broken");
});
caseEnd();

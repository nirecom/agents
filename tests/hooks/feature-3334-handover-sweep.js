"use strict";
// Tests: hooks/stop-session-handover.js, hooks/stop-session-handover/sweep.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: the Stop of any session settles a handover nobody else settled, without holding that session up.
// TL3 gap: a real Stop of another session, and the upstream it brings back.
// Closest-to-action mitigation: the real hook entry on real ticket files; only the detached start is recorded.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const F = require("../lib/session-handover-fixture");

const hook = F.load("hooks/stop-session-handover.js");
after(F.cleanup);
beforeEach(() => { F.clearTickets(); F.dropSessions(); });

// stop(at) -> { out, relays } of one Stop of a session that has no handover of its own.
async function stop(at = F.T0) {
  const relays = [];
  const input = { session_id: F.nextSid(), cwd: F.REPO, hook_event_name: "Stop", background_tasks: [] };
  const out = await hook.run(input, { now: () => at, sleep: () => assert.fail("the session was held up"), relay: (r) => { relays.push(r); } });
  if (out) assert.ok(!out.decision, "the session was asked to go on");
  return { out, relays, text: (out && out.systemMessage) || "" };
}
const settled = (id) => [{ kind: "settle", ticketId: id }];
// stranded(restart, o) -> a cancelled ticket whose upstream has not gone on yet.
const stranded = (restart = {}, o = {}) => F.putTicket({ status: "cancelled", reason: "deadline-passed", settled_at: F.iso(F.T0), restart }, o);

caseBegin("handover-sweep-when", "hooks/stop-session-handover/sweep.js");
test("without a marker nothing is read or done", async () => {
  assert.deepStrictEqual(await stop(), { out: null, relays: [], text: "" });
  stranded({}, { open: false });
  assert.deepStrictEqual((await stop()).relays, []);
});
test("a ticket is left alone until its deadline, then settled with a message that says what and why", async () => {
  const sid = F.putSession(F.nextSid());
  const t = F.putTicket({ upstream: { sid } });
  const before = await stop(F.T0 + 299 * F.SEC);
  assert.deepStrictEqual([before.relays, before.text], [[], ""]);
  const r = await stop(F.T0 + 301 * F.SEC);
  assert.deepStrictEqual(r.relays, settled(t.ticket_id));
  assert.ok(r.text.includes(sid.slice(0, 8)), r.text);
});
test("a ticket that cannot be read stops neither the session nor the other tickets", async () => {
  const broken = F.putTicket({});
  fs.writeFileSync(F.ticketFile(broken.ticket_id), "{");
  const t = stranded();
  assert.deepStrictEqual((await stop()).relays, settled(t.ticket_id));
});
test("a failing start of the settler does not fail the Stop", async () => {
  stranded();
  const input = { session_id: F.nextSid(), cwd: F.REPO, hook_event_name: "Stop", background_tasks: [] };
  const out = await hook.run(input, { now: () => F.T0, sleep: () => {}, relay: () => { throw new Error("x"); } });
  assert.ok(!out || !out.decision);
});
caseEnd();

caseBegin("handover-sweep-retry", "hooks/stop-session-handover/sweep.js");
test("an upstream that did not go on is tried again, 60 s apart, three times", async () => {
  for (const [name, restart, tried] of [
    ["never tried", {}, true],
    ["59 s ago", { count: 1, last_at: F.iso(F.T0 - 59 * F.SEC) }, false],
    ["60 s ago", { count: 2, last_at: F.iso(F.T0 - 60 * F.SEC) }, true],
    ["three times", { count: 3, last_at: F.iso(F.T0 - F.DAY) }, false],
  ]) {
    F.clearTickets();
    const t = stranded(restart);
    assert.deepStrictEqual((await stop()).relays, tried ? settled(t.ticket_id) : [], name);
  }
});
test("after the third failure the command to run by hand is shown once", async () => {
  const t = stranded({ count: 3, last_at: F.iso(F.T0 - F.DAY) });
  const first = await stop();
  assert.ok(first.text.includes(`claude --resume ${t.upstream.sid} --bg "`), first.text);
  assert.ok(first.text.includes(t.ticket_id), "the prompt in the command does not name the ticket");
  assert.ok(!F.isOpen(t.ticket_id));
  assert.strictEqual((await stop()).text, "");
});
caseEnd();

"use strict";
// Tests: hooks/session-handover-prompt.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: a prompt to the upstream never gets lost, a restarted upstream learns why it goes on, a copy of it does nothing,
// and the downstream makes itself known.
// TL3 gap: a real user prompt while the Stop hook waits.
// Closest-to-action mitigation: the real hook entry on real ticket, job and control files.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const F = require("../lib/session-handover-fixture");

const hook = F.load("hooks/session-handover-prompt.js");
const restart = F.load("hooks/lib/session-handover/restart.js");
after(F.cleanup);
beforeEach(() => F.clearTickets());

async function say(sid, prompt, at = F.T0 + F.SEC) {
  const relays = [];
  const out = await hook.run({ session_id: sid, prompt, cwd: F.REPO, hook_event_name: "UserPromptSubmit" }, { now: () => at, relay: (r) => { relays.push(r); } });
  return { block: (out && out.block) || null, context: (out && out.context) || "", relays };
}
const asked = { requested_at: F.iso(F.T0) };
const LATE = F.T0 + 301 * F.SEC;

caseBegin("handover-prompt-to-upstream", "hooks/session-handover-prompt.js");
for (const [name, over, at, passes, open] of [
  ["before the stop was asked for", {}, undefined, true, true],
  ["after it, past the deadline", { stop: asked }, LATE, true, true],
  ["after it, in time", { stop: asked }, undefined, false, true],
  ["established", { stop: asked, status: "established" }, undefined, false, false],
  ["established, long after the deadline", { stop: asked, status: "established" }, LATE, false, false],
]) {
  test(name, async () => {
    const t = F.putTicket(Object.assign({ downstream: { sid: F.nextSid(), name: "the-next-one" } }, over), { open });
    const r = await say(t.upstream.sid, "please also fix the title", at);
    const now = F.getTicket(t.ticket_id);
    if (passes) {
      assert.strictEqual(r.block, null);
      assert.strictEqual(now.status, "cancelled");
      assert.deepStrictEqual(r.relays, [{ kind: "settle", ticketId: t.ticket_id }]);
    } else {
      assert.ok(r.block.includes("the-next-one"), r.block);
      assert.strictEqual(now.status, t.status);
      assert.deepStrictEqual(r.relays, []);
    }
  });
}
test("a session of no ticket, and an unreadable ticket, pass untouched", async () => {
  const t = F.putTicket({});
  assert.deepStrictEqual(await say(F.nextSid(), "hello"), { block: null, context: "", relays: [] });
  require("node:fs").writeFileSync(F.ticketFile(t.ticket_id), "{");
  assert.strictEqual((await say(t.upstream.sid, "hello")).block, null);
});
caseEnd();

caseBegin("handover-prompt-restart", "hooks/session-handover-prompt.js");
test("the restarted upstream records its start and is told why and where it goes on", async () => {
  for (const type of ["workflow", "pm"]) {
    const t = F.putTicket({ session_type: type, status: "cancelled", reason: "deadline-passed", upstream: { checkout: F.under("its-own-checkout") } });
    const r = await say(t.upstream.sid, restart.restartPrompt(t));
    assert.strictEqual(r.block, null);
    assert.ok(F.getTicket(t.ticket_id).restart.done_at, `${type}: no start recorded`);
    if (type === "workflow") {
      assert.ok(r.context.includes("its-own-checkout"), r.context);
      assert.match(r.context, /next-step/);
    }
  }
});
test("run by hand on a ticket nobody settled, it settles that ticket first", async () => {
  const t = F.putTicket({ stop: asked });
  const r = await say(t.upstream.sid, restart.restartPrompt(t), LATE);
  const now = F.getTicket(t.ticket_id);
  assert.strictEqual(r.block, null);
  assert.strictEqual(now.status, "cancelled");
  assert.ok(now.restart.done_at);
  assert.deepStrictEqual(r.relays, [{ kind: "settle", ticketId: t.ticket_id }]);
});
test("it does not wake the upstream of an established handover", async () => {
  const t = F.putTicket({ stop: asked, status: "established" }, { open: false });
  assert.ok((await say(t.upstream.sid, restart.restartPrompt(t))).block);
  assert.strictEqual(F.getTicket(t.ticket_id).restart.done_at, null);
});
test("a copy is stopped and named in the ticket, once", async () => {
  const t = F.putTicket({ status: "cancelled", reason: "deadline-passed" });
  const copy = F.nextSid();
  for (let i = 0; i < 2; i++) assert.ok((await say(copy, restart.restartPrompt(t))).block);
  const now = F.getTicket(t.ticket_id);
  assert.deepStrictEqual(now.restart.copies, [copy]);
  assert.strictEqual(now.restart.done_at, null);
});
caseEnd();

caseBegin("handover-prompt-downstream", "hooks/session-handover-prompt.js");
const first = (t) => `/resume-session --from ${t.upstream.sid} --ticket ${t.ticket_id}`;
test("the launched session claims its ticket, and the ticket knows its id", async () => {
  const sid = F.nextSid();
  const { attachId } = F.launched(sid);
  const t = F.putTicket({ downstream: { attach_id: attachId } });
  assert.strictEqual((await say(sid, first(t))).block, null);
  assert.strictEqual(F.getControl(sid).as_downstream, t.ticket_id);
  assert.strictEqual(F.getTicket(t.ticket_id).downstream.sid, sid);
});
test("a session the ticket did not launch cannot claim it", async () => {
  const sid = F.nextSid();
  F.launched(sid);
  for (const downstream of [{ attach_id: "ffffffff" }, { attach_id: "ffffffff", sid: F.nextSid() }]) {
    const t = F.putTicket({ downstream });
    await say(sid, first(t));
    assert.strictEqual(F.getTicket(t.ticket_id).downstream.sid, downstream.sid || null);
  }
});
test("a plain /resume-session, an id of a wrong form and an unknown id leave no trace", async () => {
  for (const tail of ["", ` --ticket ../../x`, ` --ticket ${F.P.uuid(9)}`]) {
    const sid = F.nextSid();
    assert.strictEqual((await say(sid, `/resume-session --from ${F.nextSid()}${tail}`)).block, null);
    if (!tail.includes(F.P.uuid(9))) assert.deepStrictEqual(F.getControl(sid), {}, tail);
  }
});
caseEnd();

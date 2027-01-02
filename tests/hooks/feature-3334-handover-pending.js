"use strict";
// Tests: hooks/lib/session-handover/pending.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: a session is a party of a handover only through a readable ticket that is issued and in time.
// TL3 gap: none of its own; the callers (gate, Stop hook, watch) are tested in the other feature-3334 files.
// Closest-to-action mitigation: real ticket files, each fault beside a good ticket that has to be found.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const F = require("../lib/session-handover-fixture");

const { pendingTicketOf, pendingAsDownstream } = F.load("hooks/lib/session-handover/pending.js");
beforeEach(F.clearTickets);
after(F.cleanup);

const LIMIT = 300 * F.SEC;
// Both sides of a ticket: how a session becomes that party, and which function looks for it.
const SIDES = { upstream: pendingTicketOf, downstream: pendingAsDownstream };
const put = (side, sid, over = {}, o = {}) => F.putTicket(Object.assign({}, over, { [side]: { sid } }), o).ticket_id;
const found = (side, sid, at = F.T0) => { const t = SIDES[side](sid, at); return t && t.ticket_id; };

// Each fault is written for `sid`; none of them may be returned.
const FAULTS = {
  expired: (side, sid) => put(side, sid, {}, { issuedAt: F.T0 - LIMIT - 1 }),
  cancelled: (side, sid) => put(side, sid, { status: "cancelled" }),
  established: (side, sid) => put(side, sid, { status: "established" }),
  "cut off": (side, sid) => { const id = put(side, sid); fs.writeFileSync(F.ticketFile(id), fs.readFileSync(F.ticketFile(id), "utf8").slice(0, -5)); },
  "without deadlines": (side, sid) => { const id = put(side, sid); fs.writeFileSync(F.ticketFile(id), JSON.stringify(Object.assign(F.getTicket(id), { deadlines: {} }))); },
  "of another id": (side, sid) => { const id = put(side, sid); fs.writeFileSync(F.ticketFile(id), JSON.stringify(Object.assign(F.getTicket(id), { ticket_id: F.P.uuid(7) }))); },
  "a marker alone": (side, sid) => fs.rmSync(F.ticketFile(put(side, sid))),
  "without a marker": (side, sid) => put(side, sid, {}, { open: false }),
};

caseBegin("handover-pending", "hooks/lib/session-handover/pending.js");
test("an issued ticket is found by its own party only, up to the deadline", () => {
  for (const side of Object.keys(SIDES)) {
    const other = side === "upstream" ? "downstream" : "upstream";
    const sid = F.nextSid();
    const id = put(side, sid);
    assert.strictEqual(found(side, sid), id, side);
    assert.strictEqual(found(side, sid, F.T0 + LIMIT), id, side);
    assert.strictEqual(found(side, sid, F.T0 + LIMIT + 1), null, side);
    assert.strictEqual(found(other, sid), null, side);
    assert.strictEqual(found(side, F.nextSid()), null, side);
  }
});
for (const [name, write] of Object.entries(FAULTS)) {
  test(`not returned: ${name}; a good ticket beside it still is`, () => {
    for (const side of Object.keys(SIDES)) {
      const sid = F.nextSid();
      write(side, sid);
      assert.strictEqual(found(side, sid), null, side);
      const id = put(side, sid);
      assert.strictEqual(found(side, sid), id, side);
    }
  });
}
test("without a ticket directory there is none", () => {
  for (const side of Object.keys(SIDES)) assert.strictEqual(found(side, F.nextSid()), null, side);
});
caseEnd();

"use strict";
// Tests: bin/lib/session-handover/stages.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: a ticket passes its stages one by one, only while it is issued and in time; a refused step writes nothing.
// TL3 gap: two processes that move the same ticket at the same moment.
// Closest-to-action mitigation: the real ticket writer under its own lock, on real ticket files.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const F = require("../lib/session-handover-fixture");

const { advance } = F.load("bin/lib/session-handover/stages.js");
after(F.cleanup);

const ORDER = ["issued", "copying", "copied", "stopped", "reassigning", "reassigned"];
const DEADLINE = F.T0 + 300 * F.SEC;
const text = (id) => fs.readFileSync(F.ticketFile(id), "utf8");

// assertRefused(over, to, at, name): advance says no, fn is not asked, and the ticket stays byte for byte.
function assertRefused(over, to, at, name) {
  const id = F.putTicket(over).ticket_id;
  const before = text(id);
  let asked = 0;
  assert.strictEqual(advance(id, to, at, () => { asked += 1; }), false, name);
  assert.strictEqual(asked, 0, name);
  assert.strictEqual(text(id), before, name);
}

caseBegin("stage-order", "bin/lib/session-handover/stages.js");
test("a ticket goes through every stage in order, each adding what it learned", () => {
  const id = F.putTicket().ticket_id;
  for (const to of ORDER.slice(1)) {
    assert.strictEqual(advance(id, to, F.T0, (t) => { t.post[to] = "seen"; }), true, to);
    assert.strictEqual(F.getTicket(id).stage, to);
  }
  assert.deepStrictEqual(Object.keys(F.getTicket(id).post), ORDER.slice(1));
});
test("every step other than the next one is refused: a skip, a repeat and a way back", () => {
  for (const [i, stage] of ORDER.entries()) {
    for (const [j, to] of ORDER.entries()) if (j !== i + 1) assertRefused({ stage }, to, F.T0, `${stage} -> ${to}`);
    assertRefused({ stage }, "no-such-stage", F.T0, `${stage} -> no-such-stage`);
  }
});
test("the deadline itself is in time; a millisecond later every step is refused", () => {
  assert.strictEqual(advance(F.putTicket().ticket_id, "copying", DEADLINE), true);
  for (const [i, to] of ORDER.slice(1).entries()) assertRefused({ stage: ORDER[i] }, to, DEADLINE + 1, `late ${to}`);
});
test("a settled ticket moves no further", () => {
  for (const status of ["cancelled", "established"]) {
    for (const [i, to] of ORDER.slice(1).entries()) assertRefused({ status, stage: ORDER[i] }, to, F.T0, `${status} ${to}`);
  }
});
test("a ticket that is missing or broken moves nowhere and is not written", () => {
  const { ticket_id: id } = F.putTicket();
  fs.writeFileSync(F.ticketFile(id), "{");
  assert.strictEqual(advance(id, "copying", F.T0), false);
  assert.strictEqual(text(id), "{");
  const unknown = F.P.uuid(0xdead);
  assert.strictEqual(advance(unknown, "copying", F.T0), false);
  assert.ok(!fs.existsSync(F.ticketFile(unknown)));
});
caseEnd();

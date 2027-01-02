"use strict";
// Pushes of the shared record that fail, for tests/hooks/feature-3383-pm-requests.js (#3383): another PC pushed first,
// or the push is refused and the record is as it was. The record and the timers are asserted on their own.
const { test } = require("node:test");
const assert = require("node:assert");
const F = require("./fixture");
const R = require("./shared-record");
const { setup, inCharge, untouched, loaded, pmAlive, iso, PML2 } = require("./process-cases");

const PROMOTE = { op: "promote", level: "pml2" };
const REDO_LIMIT = 3;
const theirs = (n, level = "pml1", at = R.T0 + n * 1000) => R.record({ pm: { id: `pm-rival${n}`, level }, at: iso(at) });
const waits = (w) => {
  const { req } = F.onlyRequest(w);
  assert.strictEqual(req.attempts, 1);
  assert.ok(req.last_error, "last_error says why");
  return req;
};

function lostRaceCases() {
  const RETAKEN = [
    ["promote", { pm: PML2, req: PROMOTE, host: { record: R.record() } }, "pml2", "pml2"],
    ["init of a PML2", { pm: PML2, req: { level: "pml2" }, host: { record: R.record() } }, "pml2", "pml1"],
  ];
  for (const [name, o, level, rivalLevel] of RETAKEN) {
    test(`${name} that lost a push is judged on the new record and takes it with the new record's oid`, async () => {
      const { w, pm, h, at } = setup({ ...o, host: { ...o.host, rival: (n) => (n === 1 ? theirs(n, rivalLevel) : undefined) } });
      await h.reconcile();
      assert.deepStrictEqual(h.writes, [{ expectedOid: "oid-1", current: "oid-2" }, { expectedOid: "oid-2", current: "oid-2" }]);
      inCharge(h, pm, level);
      assert.strictEqual(h.record.at, iso(at));
      assert.strictEqual(loaded(h), 1);
      assert.deepStrictEqual(F.files(w), []);
    });
  }

  const YIELDED = [
    ["promote, the new record is newer than the request", { pm: PML2, req: PROMOTE, host: { record: R.record() } }, () => theirs(1, "pml2", Date.now())],
    ["init, the empty record was taken", {}, () => theirs(1)],
    ["init of a PML2, a PML2 took the record", { pm: PML2, req: { level: "pml2" }, host: { record: R.record() } }, () => theirs(1, "pml2")],
    ["remove, another PC took the record", { pm: { archived: iso(Date.now() - 60000) }, req: { op: "remove" }, host: { record: R.mine() } }, () => theirs(1)],
  ];
  for (const [name, o, make] of YIELDED) {
    test(`a lost push judged again gives way: ${name}`, async () => {
      const taken = make();
      const { w, h } = setup({ ...o, host: { ...o.host, rival: (n) => (n === 1 ? taken : undefined) } });
      await h.reconcile();
      assert.strictEqual(h.writes.length, 1, "no push after the new judgement");
      untouched(h, taken);
      assert.strictEqual(loaded(h), 0);
      assert.deepStrictEqual(F.files(w), []);
    });
  }

  // The rival stops after 12 pushes, so an implementation without a limit fails here instead of hanging.
  test("a push that keeps losing is redone 3 times, then the request waits", async () => {
    const { w, pm, h } = setup({ pm: PML2, req: PROMOTE, host: { record: R.record(), rival: (n) => (n <= 12 ? theirs(n) : undefined) } });
    await h.reconcile();
    assert.strictEqual(h.writes.length, 1 + REDO_LIMIT);
    assert.deepStrictEqual(h.writes.map((x) => x.expectedOid), ["oid-1", "oid-2", "oid-3", "oid-4"]);
    untouched(h, theirs(1 + REDO_LIMIT));
    assert.strictEqual(loaded(h), 0);
    pmAlive(pm);
    waits(w);
  });

  test("the third redo may still win", async () => {
    const { w, pm, h } = setup({ pm: PML2, req: PROMOTE, host: { record: R.record(), rival: (n) => (n <= REDO_LIMIT ? theirs(n) : undefined) } });
    await h.reconcile();
    assert.strictEqual(h.writes.length, 1 + REDO_LIMIT);
    inCharge(h, pm, "pml2");
    assert.strictEqual(loaded(h), 1);
    assert.deepStrictEqual(F.files(w), []);
  });
}

function refusedPushCases() {
  test("promote refused while another PC stays in the record: that PC keeps the charge and the PM is told it is unfinished", async () => {
    const before = R.record({ pm: { id: "pm-elsewhere1", level: "pml2" } });
    const { w, pm, h } = setup({ pm: PML2, req: PROMOTE, host: { record: before, pushFails: true } });
    await h.reconcile();
    assert.strictEqual(h.writes.length, 1, "an unchanged record is no lost race, so nothing is redone");
    untouched(h, before);
    assert.strictEqual(loaded(h), 0);
    pmAlive(pm);
    assert.ok(F.P.readPm(pm.sid).pml2, "the promotion of the PM itself stands");
    const req = waits(w);
    for (const lang of ["english", "japanese"]) {
      const line = F.load("hooks/lib/cron-jobs/enqueue.js").pendingNotice({ now: Date.now(), root: F.TREE, lang });
      assert.match(String(line), /cron-jobs"? reconcile --from installer/, lang);
      if (lang === "english") assert.ok(line.includes(req.last_error), line);
    }
  });

  const MINE = [
    ["promote", { pm: PML2, req: PROMOTE }],
    ["remove", { pm: { archived: iso(Date.now() - 60000) }, req: { op: "remove" } }],
  ];
  for (const [name, o] of MINE) {
    test(`${name} refused while this PC stays in the record: this PC keeps the charge and its timer runs`, async () => {
      const before = R.mine();
      const { w, h } = setup({ ...o, host: { record: before, pushFails: true } });
      await h.reconcile();
      assert.strictEqual(h.writes.length, 1);
      untouched(h, before);
      assert.strictEqual(loaded(h), 1);
      assert.strictEqual(h.count("release"), 0);
      waits(w);
    });
  }
}

module.exports = { lostRaceCases, refusedPushCases };

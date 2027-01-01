"use strict";
// processRequests cases of tests/hooks/feature-3383-pm-requests.js (#3383), run through reconcile.js with a faked
// shared record and scheduler. Each case asserts the PC in charge, the timers and the PM record on their own.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./fixture");
const R = require("./shared-record");

const { P } = F;
const iso = (ms) => new Date(ms).toISOString();
const OTHER_NEW = "pm-elsewhere1";

// setup({pm, req, host}) -> {w, pm, h, at}: one live PM of o/r and its request, one minute old.
function setup(o = {}) {
  const w = F.world();
  const pm = F.seed(o.pm);
  const at = o.at === undefined ? Date.now() - 60000 : o.at;
  if (o.req !== null) F.putRequest(w, { pm_id: pm.id, at: iso(at), ...o.req });
  return { w, pm, at, h: R.host(o.host) };
}
const inCharge = (h, pm, level) => assert.deepStrictEqual([h.record && h.record.pc, h.record && h.record.pm.id, h.record && h.record.pm.level], [F.MY_PC, pm.id, level]);
const untouched = (h, before) => {
  assert.deepStrictEqual(h.record, before);
  assert.strictEqual(h.count("record-written") + h.count("record-cleared"), 0);
};
const loaded = (h) => h.timers.filter((t) => t.state === "loaded").length;
const pmAlive = (pm) => assert.strictEqual(P.readPm(pm.sid).archived_at, null);
const PML2 = { pml2: "2099-01-01T00:00:00.000Z" };

function chargeCases() {
  test("init with an empty record: the timer is registered first, then this PC is written with the command's time", async () => {
    const { w, pm, h, at } = setup();
    const r = await h.reconcile();
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(h.record, { v: 1, pc: F.MY_PC, pm: { id: pm.id, level: "pml1" }, at: iso(at) });
    assert.ok(h.events.indexOf("register") >= 0 && h.events.indexOf("register") < h.events.indexOf("record-written"), h.events.join(","));
    assert.strictEqual(loaded(h), 1);
    pmAlive(pm);
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(await h.processed, { processed: 1, remaining: 0 });
  });

  const OVERWRITE = [
    ["a PML1 PC does not take the record of another PML1 PC", "pml1", "pml1", false],
    ["a PML1 PC does not take the record of a PML2 PC", "pml1", "pml2", false],
    ["a PML2 PC takes the record a PML1 wrote", "pml2", "pml1", true],
    ["a PML2 PC does not take the record of another PML2 PC by init", "pml2", "pml2", false],
  ];
  for (const [name, level, held, taken] of OVERWRITE) {
    test(`init: ${name}`, async () => {
      const before = R.record({ pm: { id: OTHER_NEW, level: held } });
      const { w, pm, h } = setup({ pm: level === "pml2" ? PML2 : {}, req: { level }, host: { record: before } });
      await h.reconcile();
      if (taken) inCharge(h, pm, level); else untouched(h, before);
      assert.strictEqual(loaded(h), taken ? 1 : 0);
      assert.deepStrictEqual(F.files(w), []);
    });
  }

  test("init on the PC already in charge leaves the record as it is and only registers", async () => {
    const before = R.mine();
    const { w, h } = setup({ host: { record: before } });
    await h.reconcile();
    untouched(h, before);
    assert.strictEqual(loaded(h), 1);
    assert.deepStrictEqual(F.files(w), []);
  });

  test("promote takes the record of a PML2 on another PC", async () => {
    const { w, pm, h, at } = setup({ pm: PML2, req: { op: "promote", level: "pml2" }, host: { record: R.record({ pm: { id: OTHER_NEW, level: "pml2" } }) } });
    await h.reconcile();
    inCharge(h, pm, "pml2");
    assert.strictEqual(h.record.at, iso(at));
    assert.deepStrictEqual(F.files(w), []);
  });

  test("promote older than the record is dropped", async () => {
    const at = Date.now() - 60000;
    const before = R.record({ at: iso(at + 1000), pm: { id: OTHER_NEW, level: "pml2" } });
    const { w, pm, h } = setup({ at, pm: PML2, req: { op: "promote", level: "pml2" }, host: { record: before } });
    await h.reconcile();
    untouched(h, before);
    assert.strictEqual(loaded(h), 0);
    pmAlive(pm);
    assert.deepStrictEqual(F.files(w), []);
  });

  for (const op of ["init", "promote"]) {
    test(`${op} of a PM that has ended is dropped`, async () => {
      const { w, h } = setup({ pm: { archived: iso(Date.now()) }, req: { op } });
      await h.reconcile();
      untouched(h, null);
      assert.strictEqual(loaded(h), 0);
      assert.deepStrictEqual(F.files(w), []);
    });
  }

  test("both keys off: this PC is written, no timer is registered", async () => {
    const { w, pm, h } = setup();
    F.setKeys("off");
    await h.reconcile();
    inCharge(h, pm, "pml1");
    assert.strictEqual(h.count("register"), 0);
    assert.deepStrictEqual(F.files(w), []);
  });
}

function removeCases() {
  const ended = { archived: iso(Date.now() - 60000) };
  test("remove empties the record this PC holds once no PM of the repo is left", async () => {
    const { w, h } = setup({ pm: ended, req: { op: "remove" }, host: { record: R.mine() } });
    await h.reconcile();
    assert.strictEqual(h.record, null);
    assert.strictEqual(h.count("record-cleared"), 1);
    assert.deepStrictEqual(F.files(w), []);
  });

  const KEEPS = [
    ["another PC is in charge", R.record(), null],
    ["another PM of the repo is alive here", R.mine(), {}],
    ["another PM of the repo is alive, its repo in other letter case", R.mine(), { repo: "O/R" }],
  ];
  for (const [name, before, second] of KEEPS) {
    test(`remove leaves the record when ${name}`, async () => {
      const { w, h } = setup({ pm: ended, req: { op: "remove" }, host: { record: before } });
      if (second) F.seed(second);
      await h.reconcile();
      untouched(h, before);
      assert.deepStrictEqual(F.files(w), []);
    });
  }

  test("remove: a live PM of another repo does not keep this PC in charge", async () => {
    const { h } = setup({ pm: ended, req: { op: "remove" }, host: { record: R.mine() } });
    const other = F.seed({ repo: "o/other" });
    await h.reconcile();
    assert.strictEqual(h.record, null);
    pmAlive(other);
  });

  for (const [name, make] of [
    ["a live PM without a repo", () => F.seed({ repo: null })],
    ["an unreadable PM state file", () => fs.writeFileSync(P.statePath(F.newSid()), "{ broken")],
  ]) {
    test(`remove waits while there is ${name}`, async () => {
      const before = R.mine();
      const { w, h } = setup({ pm: ended, req: { op: "remove" }, host: { record: before } });
      make();
      await h.reconcile();
      untouched(h, before);
      assert.strictEqual(F.onlyRequest(w).req.op, "remove");
      assert.strictEqual((await h.processed).remaining, 1);
    });
  }

  test("a /pm-remove that lands during the push of init wins", async () => {
    const s = setup({ host: { onPush: () => {
      F.endPm(s.pm.sid);
      F.putRequest(s.w, { op: "remove", pm_id: s.pm.id, at: iso(Date.now()) });
    } } });
    await s.h.reconcile();
    assert.strictEqual(s.h.count("record-written"), 1, "init was pushed first");
    assert.strictEqual(s.h.record, null);
    assert.deepStrictEqual(F.files(s.w), []);
  });
}

function retryCases() {
  test("a failed registration still moves the charge and keeps the request with the reason", async () => {
    const { w, pm, h } = setup({ host: { registerFails: true } });
    const r = await h.reconcile();
    assert.strictEqual(r.code, 1);
    inCharge(h, pm, "pml1");
    assert.strictEqual(loaded(h), 0);
    pmAlive(pm);
    const first = F.onlyRequest(w).req;
    assert.strictEqual(first.attempts, 1);
    assert.ok(first.last_error, "last_error says why");
    await h.reconcile();
    assert.strictEqual(F.onlyRequest(w).req.attempts, 2);
    assert.strictEqual(F.onlyRequest(w).req.at, first.at);
  });

  const DISABLED = [{ scheduler: "systemd", name: "cron-jobs", state: "disabled", times: ["3:00", "15:00"], command: null }];
  for (const from of ["runner", "session"]) {
    test(`a timer turned off by hand, found from ${from}: the charge moves, the timer stays off, the request waits`, async () => {
      const { w, pm, h } = setup({ host: { timers: DISABLED } });
      const r = await h.reconcile({ from });
      assert.strictEqual(r.code, 3);
      inCharge(h, pm, "pml1");
      assert.strictEqual(h.count("register") + h.count("release"), 0);
      assert.deepStrictEqual(h.timers, DISABLED);
      const { req } = F.onlyRequest(w);
      assert.strictEqual(req.attempts, 1);
      assert.ok(req.last_error);
    });
  }

  test("a timer turned off by hand is turned on again from a PM command", async () => {
    const { w, pm, h } = setup({ host: { timers: DISABLED } });
    const r = await h.reconcile({ from: "pm" });
    assert.strictEqual(r.code, 0);
    inCharge(h, pm, "pml1");
    assert.strictEqual(loaded(h), 1);
    assert.deepStrictEqual(F.files(w), []);
  });

  for (const [name, host] of [["a refused push", { pushFails: true }], ["an unreadable record", { unreadable: true }]]) {
    test(`${name} keeps the request with the reason`, async () => {
      const { w, pm, h } = setup({ host });
      await h.reconcile();
      untouched(h, null);
      pmAlive(pm);
      const { req } = F.onlyRequest(w);
      assert.strictEqual(req.attempts, 1);
      assert.ok(req.last_error);
    });
  }

  for (const op of ["init", "promote"]) {
    test(`${op} is given up 7 days after its own time, however new the file is`, async () => {
      const now = Date.now();
      const { w, h } = setup({ at: now - 7 * F.DAY - 60000, pm: PML2, req: { op, attempts: 3, last_error: "x" } });
      await h.reconcile({ now });
      untouched(h, null);
      assert.strictEqual(h.count("register"), 0);
      assert.deepStrictEqual(F.files(w), []);
    });
  }

  test("a request just inside 7 days is still handled, however old the file is", async () => {
    const now = Date.now();
    const { w, pm, h } = setup({ at: now - 7 * F.DAY + 3600000 });
    const file = path.join(w.requests, F.onlyRequest(w).name);
    fs.utimesSync(file, new Date(now - 30 * F.DAY), new Date(now - 30 * F.DAY));
    await h.reconcile({ now });
    inCharge(h, pm, "pml1");
  });

  test("a held PM lock leaves the request and changes nothing", async () => {
    const { w, h } = setup();
    fs.writeFileSync(path.join(w.state, "pm.lock"), JSON.stringify({ pid: process.pid, token: "fixture", host: os.hostname(), at: iso(Date.now()) }));
    await h.reconcile({ pmLockWaitMs: 100 });
    untouched(h, null);
    assert.strictEqual(F.files(w).length, 1);
    assert.strictEqual((await h.processed).remaining, 1);
  });
}

module.exports = { chargeCases, removeCases, retryCases, setup, inCharge, untouched, loaded, pmAlive, iso, PML2 };

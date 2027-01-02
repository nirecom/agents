"use strict";
// Half-written request cases of tests/hooks/feature-3383-pm-requests.js (#3383): enqueue.js alone, then a command
// stopped at each of its three points and what the next process does with what it left.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");
const R = require("./shared-record");

const { P } = F;
const OLD = "2026-11-05T00:00:00.000Z";
const AT = "2026-12-20T03:04:05.000Z";
const LATER = "2026-12-20T03:04:05.001Z";
const enqueue = () => F.load("hooks/lib/cron-jobs/enqueue.js");
const settle = () => enqueue().settlePending({ entriesReport: F.load("hooks/pm-session/scan.js").listPmFilesReport() });

function enqueueCases() {
  test("writePending, commitPending and dropPending move one request through its stages", () => {
    const w = F.world();
    const { path: first } = enqueue().writePending({ op: "init", repo: "o/r", pm_id: "pm-a", level: "pml1", at: AT });
    assert.strictEqual(path.dirname(path.resolve(first)), path.resolve(w.requests));
    assert.strictEqual(F.onlyRequest(w).pending, true);
    assert.deepStrictEqual(F.onlyRequest(w).req, { v: 1, op: "init", repo: "o/r", pm_id: "pm-a", level: "pml1", at: AT, attempts: 0, last_error: null });
    enqueue().commitPending(first);
    assert.strictEqual(F.onlyRequest(w).pending, false);
    assert.strictEqual(F.onlyRequest(w).name, path.basename(first).replace(".pending.json", ".json"));
    const { path: second } = enqueue().writePending({ op: "remove", repo: "o/r", pm_id: "pm-a", level: "pml1", at: LATER });
    enqueue().dropPending(second);
    assert.strictEqual(F.onlyRequest(w).req.op, "init", "only the dropped request is gone");
  });

  test("two requests of the same millisecond keep both files", () => {
    const w = F.world();
    for (const id of ["pm-a", "pm-b"]) enqueue().writePending({ op: "init", repo: "o/r", pm_id: id, level: "pml1", at: AT });
    assert.deepStrictEqual(F.files(w).map((f) => f.req.pm_id).sort(), ["pm-a", "pm-b"]);
  });

  test("spawnReconcile reports a failed start instead of throwing", () => {
    F.world();
    const r = enqueue().spawnReconcile({ from: "session", root: F.TREE }, { spawn: () => { throw new Error("no such program"); } });
    assert.strictEqual(r.ok, false);
    assert.match(String(r.error && r.error.message ? r.error.message : r.error), /no such program/);
  });

  // want: true = confirmed, false = dropped.
  const SETTLE = [
    ["init, the PM is alive with that repo", { op: "init" }, {}, true],
    ["init, the PM record has another repo", { op: "init" }, { repo: "o/other" }, false],
    ["init, the PM record has no repo", { op: "init" }, { repo: null }, false],
    ["init, the PM ended", { op: "init" }, { archived: LATER }, false],
    ["promote, the PM is promoted at the request's time", { op: "promote" }, { pml2: AT }, true],
    ["promote, the PM is promoted later", { op: "promote" }, { pml2: LATER }, true],
    ["promote, only an earlier promotion exists", { op: "promote" }, { pml2: OLD }, false],
    ["promote, the PM was never promoted", { op: "promote" }, {}, false],
    ["promote, promoted for another repo only", { op: "promote" }, { pml2: LATER, pml2Repo: "o/other" }, false],
    ["promote, the PM ended", { op: "promote" }, { pml2: LATER, archived: LATER }, false],
    ["remove, the PM ended", { op: "remove" }, { archived: AT }, true],
    ["remove, the PM is alive", { op: "remove" }, {}, false],
  ];
  for (const [name, req, seed, want] of SETTLE) {
    test(`settlePending: ${name} -> ${want ? "confirmed" : "dropped"}`, () => {
      const w = F.world();
      const pm = F.seed(seed);
      F.putRequest(w, { ...req, pm_id: pm.id, at: AT }, { pending: true });
      settle();
      assert.deepStrictEqual(F.files(w).map((f) => [f.pending, f.req.op]), want ? [[false, req.op]] : []);
    });
  }

  test("settlePending: remove of a PM with no record at all is confirmed, init and promote are dropped", () => {
    const w = F.world();
    for (const op of ["init", "promote", "remove"]) F.putRequest(w, { op, pm_id: "pm-gone", at: AT }, { pending: true });
    settle();
    assert.deepStrictEqual(F.files(w).map((f) => [f.pending, f.req.op]), [[false, "remove"]]);
  });

  test("settlePending keeps every pending request while a PM state file is unreadable", () => {
    const w = F.world();
    const pm = F.seed();
    const ops = ["init", "promote", "remove"];
    for (const op of ops) F.putRequest(w, { op, pm_id: pm.id, at: AT }, { pending: true });
    fs.writeFileSync(P.statePath(F.newSid()), "{ broken");
    settle();
    assert.deepStrictEqual(F.files(w).map((f) => f.pending), ops.map(() => true));
  });
}

function noticeCases() {
  const now = Date.now();
  const ago = (min) => new Date(now - min * 60000).toISOString();
  const notice = (lang = "english") => enqueue().pendingNotice({ now, root: F.TREE, lang });
  const TABLE = [
    ["no request", null, {}, false],
    ["a fresh request", { at: ago(1) }, {}, false],
    ["a fresh request that failed once", { at: ago(1), attempts: 1, last_error: "fixture-reason" }, {}, true],
    ["a request 11 minutes old", { at: ago(11) }, {}, true],
    ["a fresh pending request", { at: ago(1) }, { pending: true }, false],
    ["a pending request 11 minutes old", { at: ago(11) }, { pending: true }, true],
  ];
  for (const [name, req, how, want] of TABLE) {
    test(`pendingNotice: ${name} -> ${want ? "one line" : "null"}`, () => {
      const w = F.world();
      if (req) {
        const file = F.putRequest(w, req, how);
        fs.utimesSync(file, new Date(req.at), new Date(req.at));
      }
      const line = notice();
      if (!want) return assert.strictEqual(line, null);
      assert.ok(typeof line === "string" && !line.trim().includes("\n"), JSON.stringify(line));
      assert.match(line, /cron-jobs"? reconcile --from installer/);
      if (req.last_error) assert.ok(line.includes("fixture-reason"), line);
      return undefined;
    });
  }
}

const COMMANDS = {
  init: { args: "PM-stop #101 theme", name: "pm-init" },
  promote: { args: "", name: "pm-promote", seed: {} },
  remove: { args: "#101 done", name: "pm-remove", seed: { issues: [101] } },
};
// start(op) -> {w, sid, h}: a world where the finished command would change the shared record.
function start(op, seed) {
  const w = F.world();
  const c = COMMANDS[op];
  const sid = c.seed ? F.seed({ ...c.seed, ...seed }).sid : F.newSid();
  const HOSTS = { init: {}, promote: { record: R.record() }, remove: { record: R.mine(), timers: [R.wantedTimer()] } };
  return { w, sid, h: R.host(HOSTS[op]) };
}

function stopCases() {
  for (const op of Object.keys(COMMANDS)) {
    test(`${op} stopped before the PM record is written: the record of the PC in charge and the timers stay`, async () => {
      const { w, sid, h } = start(op);
      const before = h.record;
      const timers = structuredClone(h.timers);
      F.stopped(sid, COMMANDS[op].name, COMMANDS[op].args, "request");
      assert.strictEqual(F.onlyRequest(w).pending, true);
      await h.reconcile();
      assert.deepStrictEqual(h.record, before);
      assert.strictEqual(h.count("record-written") + h.count("record-cleared"), 0);
      assert.strictEqual(h.count("register"), 0);
      // For promote another PC stays in charge, so that decision releases whatever the request is.
      if (op === "remove") assert.strictEqual(h.count("release"), 0);
      assert.deepStrictEqual(h.timers, timers);
      assert.deepStrictEqual(F.files(w), []);
    });

    for (const at of ["record", "rename"]) {
      test(`${op} stopped after the PM record is written (${at}): the next run finishes it`, async () => {
        const { w, sid, h } = start(op);
        F.stopped(sid, COMMANDS[op].name, COMMANDS[op].args, at);
        assert.strictEqual(F.onlyRequest(w).pending, at === "record");
        const id = P.readPm(sid).id;
        await h.reconcile();
        if (op === "remove") assert.strictEqual(h.record, null);
        else assert.deepStrictEqual([h.record.pc, h.record.pm.id, h.record.pm.level], [F.MY_PC, id, op === "init" ? "pml1" : "pml2"]);
        assert.deepStrictEqual(F.files(w), []);
      });
    }
  }

  test("a promote stopped before its write does not move the record of a PM promoted once before", async () => {
    const { w, sid, h } = start("promote", { pml2: OLD });
    F.stopped(sid, "pm-promote", "", "request");
    await h.reconcile();
    assert.strictEqual(h.record.pc, F.OTHER_PC);
    assert.strictEqual(P.readPm(sid).pml2.repos[0].at, OLD);
    assert.deepStrictEqual(F.files(w), []);
  });

  test("a promote stopped after its write is confirmed by the next /pm-demote before the demotion", () => {
    const { w, sid } = start("promote");
    F.stopped(sid, "pm-promote", "", "record");
    F.accepted(F.command(sid, "pm-demote", ""));
    const f = F.onlyRequest(w);
    assert.deepStrictEqual([f.pending, f.req.op], [false, "promote"]);
    const pml2 = P.readPm(sid).pml2;
    assert.ok(!pml2 || !pml2.repos.some((r) => r.repo === "o/r"), "the PM is demoted");
  });
}

module.exports = { enqueueCases, noticeCases, stopCases };

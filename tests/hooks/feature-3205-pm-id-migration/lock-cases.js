"use strict";
// Lock and time cases of tests/hooks/feature-3205-pm-id-migration.js (#3205). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const F = require("./fixture");
const { P } = F;

const done = { local_done_at: F.T0, notes_done_at: F.T0, done_at: F.T0 };

function locks() {
  test("K1 after done_at the enumeration touches neither the PM lock nor any state file", () => F.fresh(() => {
    const sid = F.legacy("PM-dn");
    F.writeRecord(done);
    const before = F.bytes(sid);
    const opened = F.withOpenLog(() => { F.scan().listPmFiles(); F.ensure("auto"); });
    // A read may reach fs.openSync too, so only the lock and temp-file opens (the write paths) are counted.
    assert.deepStrictEqual(opened.filter((p) => /\.lock$|\.tmp$/.test(p)), []);
    assert.strictEqual(F.bytes(sid), before);
    assert.ok(!fs.existsSync(F.pmLockPath()));
  }));
  test("K2 an enumeration while this process holds the PM lock does not migrate; isHeld says so", () => F.fresh(() => {
    const sid = F.legacy("PM-hl");
    const L = F.pmLock();
    assert.strictEqual(typeof L.isHeld, "function", "pm-lock.js does not export isHeld");
    assert.strictEqual(L.isHeld(), false);
    let inside;
    L.withPmLock(() => { inside = L.isHeld(); F.scan().listPmFiles(); });
    assert.strictEqual(inside, true);
    assert.ok(!F.isMigrated(sid), "migrated under a held PM lock");
  }));
  test("K3 an enumeration inside a state lock does not migrate; anyHeld says so", () => F.fresh(() => {
    const sid = F.legacy("PM-sl");
    const other = F.nextSid();
    P.seedState(other);
    const SL = P.load("hooks/workflow-state/state-io/state-lock.js");
    assert.strictEqual(typeof SL.anyHeld, "function", "state-lock.js does not export anyHeld");
    let inside;
    P.io().updateTopLevel(other, () => { inside = SL.anyHeld(); F.scan().listPmFiles(); });
    assert.strictEqual(inside, true);
    assert.strictEqual(SL.anyHeld(), false);
    assert.ok(!F.isMigrated(sid), "migrated under a held state lock");
  }));
  test("K4 a busy PM lock is tried once: no wait, no steal of a gone holder, reading still works", () => F.fresh(() => {
    const sid = F.legacy("PM-bz", { issues: [7] });
    F.lockFile(F.pmLockPath(), F.DEAD_PID, { start_ms: 1, token: "held" });
    const lock = fs.readFileSync(F.pmLockPath(), "utf8");
    const t0 = Date.now();
    const list = F.scan().listPmFiles();
    assert.ok(Date.now() - t0 < 1000, `waited ${Date.now() - t0} ms`);
    assert.strictEqual(fs.readFileSync(F.pmLockPath(), "utf8"), lock, "the lock was stolen (gone() ran)");
    assert.ok(!F.isMigrated(sid));
    assert.strictEqual(list.length, 1);
    let ran = false;
    assert.throws(() => F.pmLock().withPmLock(() => { ran = true; }, { tryOnce: true }), (e) => e.reason === "pm-lock-busy");
    assert.strictEqual(ran, false);
    assert.strictEqual(fs.readFileSync(F.pmLockPath(), "utf8"), lock);
  }));
  test("K5 a session whose state lock is busy is skipped at once and migrated on a later run", () => F.fresh(() => {
    const a = F.legacy("PM-ka");
    const b = F.legacy("PM-kb");
    F.lockFile(F.stateLockPath(b), process.pid);
    const t0 = Date.now();
    F.ensure("auto");
    assert.ok(Date.now() - t0 < 1500, `waited ${Date.now() - t0} ms on the busy state lock`);
    assert.ok(F.isMigrated(a) && !F.isMigrated(b));
    assert.ok(!(F.record() || {}).local_done_at);
    fs.rmSync(F.stateLockPath(b));
    F.ensure("auto");
    assert.ok(F.isMigrated(b));
    assert.ok((F.record() || {}).local_done_at);
  }));
  test("K6 a state that vanished mid-run is skipped, never recreated as an initial state", () => F.fresh(() => {
    const a = F.legacy("PM-va");
    const b = F.legacy("PM-vb");
    let gone = null;
    F.withRenameHook((to) => {
      if (gone) return;
      for (const [x, y] of [[a, b], [b, a]]) {
        if (to.endsWith(`${x}.json`) && F.isMigrated(x)) { fs.rmSync(P.statePath(y)); gone = y; return; }
      }
    }, () => F.ensure("auto"));
    assert.ok(gone, "no state was rewritten");
    assert.ok(!P.exists(gone), "an initial state was created for a vanished session");
  }));
}

function deadline() {
  test("D1 LOCAL_MIGRATION_MS covers phase A: a run cut in the middle resumes from where it stopped", () => F.fresh(() => {
    const sids = ["PM-d1", "PM-d2", "PM-d3"].map((t) => F.legacy(t));
    F.withClock(() => sids.some(F.isMigrated), () => F.ensure("auto"));
    const first = sids.filter(F.isMigrated);
    assert.ok(first.length >= 1 && first.length < sids.length, `migrated ${first.length} of ${sids.length} past the deadline`);
    assert.ok(!(F.record() || {}).local_done_at, "local_done_at written before every entry was done");
    const ids = first.map((s) => P.readPm(s).id);
    F.ensure("auto");
    assert.ok(sids.every(F.isMigrated));
    assert.deepStrictEqual(first.map((s) => P.readPm(s).id), ids, "a resumed run re-assigned an id");
    assert.ok((F.record() || {}).local_done_at);
  }));
  test("D2 the same deadline covers phase B: notes_done_at waits for every notes file", () => F.fresh(() => {
    F.legacy("PM-dn2");
    const notes = [1, 2, 3].map((k) => F.notesSession("PM-dn2", k));
    F.withClock(() => notes.some(F.notesMigrated), () => F.ensure("auto"));
    const doneNotes = notes.filter(F.notesMigrated);
    assert.ok(doneNotes.length < notes.length, "phase B ran past the deadline");
    assert.ok(!(F.record() || {}).notes_done_at);
    F.ensure("auto");
    assert.ok(notes.every(F.notesMigrated));
    assert.ok((F.record() || {}).notes_done_at);
  }));
  // One deadline for A and B: a cut in phase A writes neither mark and leaves phase B for the next run;
  // ensure("full") (what migrate-ids runs) ignores the deadline even with the clock already past it.
  test("D4 a cut in phase A writes neither local_done_at nor notes_done_at; the full mode finishes past the deadline", () => F.fresh(() => {
    const sids = ["PM-f1", "PM-f2", "PM-f3"].map((t) => F.legacy(t));
    const notes = F.notesSession("PM-f1");
    F.withClock(() => sids.some(F.isMigrated), () => F.ensure("auto"));
    assert.ok(sids.some(F.isMigrated) && !sids.every(F.isMigrated), "phase A was not cut in the middle");
    const rec = F.record() || {};
    assert.ok(!rec.local_done_at && !rec.notes_done_at, JSON.stringify(rec));
    assert.ok(!F.notesMigrated(notes), "phase B ran after the deadline");
    const ids = sids.filter(F.isMigrated).map((s) => [s, P.readPm(s).id]);
    F.withClock(() => true, () => F.ensure("full"));
    assert.ok(sids.every(F.isMigrated) && F.notesMigrated(notes), "the full mode stopped at the deadline");
    for (const [s, id] of ids) assert.strictEqual(P.readPm(s).id, id, "a resumed run re-assigned an id");
    const after = F.record() || {};
    assert.ok(after.local_done_at && after.notes_done_at, JSON.stringify(after));
  }));
  // Every PM state already holds its id and no notes are left, so only the listings stand between a run and
  // both marks: an uncut listing would write them even with the deadline already past.
  test("D5 a listing past the deadline is cut: phase A and B write no completion mark, and the next run writes both", () => F.fresh(() => {
    F.migrated("pm-aaaaaaaaaa", "PM-ls", ["PM-ls"]);
    const L = P.load("hooks/lib/temporary-migrations/pm-id-split/local.js");
    const N = P.load("hooks/lib/temporary-migrations/pm-id-split/notes.js");
    const past = Date.now() - 1;
    assert.strictEqual(F.scan().listPmFilesReportRaw({ deadline: past }).cut, true, "the PM state listing ran past the deadline");
    assert.strictEqual(N.targets(past), null, "the notes listing ran past the deadline");
    assert.deepStrictEqual(L.phaseA({ deadline: past, timeoutMs: 1 }), { cut: true });
    assert.deepStrictEqual(N.phaseB({ deadline: past, timeoutMs: 1 }), { cut: true });
    const rec = F.record() || {};
    assert.ok(!rec.local_done_at && !rec.notes_done_at, `a mark was written past the deadline: ${JSON.stringify(rec)}`);
    F.ensure("auto");
    const after = F.record() || {};
    assert.ok(after.local_done_at && after.notes_done_at, JSON.stringify(after));
  }));
  test("D6 the mailbox moves stop at the deadline: local_done_at waits, and the next run moves the rest", () => F.fresh(() => {
    const sid = F.legacy("PM-mb2", { retired_tags: ["PM-mb1"] });
    const tags = ["PM-mb1", "PM-mb2"];
    tags.forEach(F.seedBox);
    const idBox = () => { const id = (P.readPm(sid) || {}).id; return typeof id === "string" && F.boxExists(id); };
    F.withClock(idBox, () => F.ensure("auto"));
    assert.ok(F.isMigrated(sid), "phase A stopped before the rewrite");
    assert.strictEqual(tags.filter(F.boxExists).length, 1, "the mailbox moves were not cut after the first one");
    assert.ok(!(F.record() || {}).local_done_at, JSON.stringify(F.record()));
    F.ensure("auto");
    assert.deepStrictEqual(tags.filter(F.boxExists), [], "the next run left an old mailbox");
    const lines = fs.readFileSync(`${F.boxDir()}/${P.readPm(sid).id}.jsonl`, "utf8").trim().split("\n");
    assert.strictEqual(lines.length, 2, "a moved notification was lost or doubled");
    assert.ok((F.record() || {}).local_done_at, JSON.stringify(F.record()));
  }));
  // The deadline passes right after the first generation of the first PM is rewritten.
  test("D7 a PM whose rewrite began finishes every generation past the deadline; the next PM is left and the run is cut", () => F.fresh(() => {
    const pms = ["PM-ga", "PM-gb"].map((t) => [F.legacy(t, { archived_at: "2026-11-20T00:00:00.000Z" }), F.legacy(t)]);
    const all = pms.flat();
    const L = P.load("hooks/lib/temporary-migrations/pm-id-split/local.js");
    const r = F.withClock(() => all.some(F.isMigrated), () => L.phaseA({ deadline: Date.now() + 5000, timeoutMs: 5000 }));
    assert.deepStrictEqual(r, { cut: true });
    const begun = pms.filter((g) => g.some(F.isMigrated));
    assert.strictEqual(begun.length, 1, `rewritten PMs: ${begun.length}`);
    const [g] = begun;
    assert.ok(g.every(F.isMigrated), `a PM was cut half-written: ${g.map((s) => JSON.stringify(P.readPm(s)))}`);
    assert.strictEqual(P.readPm(g[0]).id, P.readPm(g[1]).id, "the generations of one PM got different ids");
    const other = pms.find((x) => x !== g);
    assert.ok(!other.some(F.isMigrated), "the next PM was rewritten past the deadline");
    assert.ok(!(F.record() || {}).local_done_at, JSON.stringify(F.record()));
  }));
  // TL2 limit: the child's clock cannot be stubbed, so D3 checks one run finishes everything, not the absent deadline.
  test("D3 migrate-ids finishes every file in one run", () => F.fresh(() => {
    const sids = ["PM-e1", "PM-e2"].map((t) => F.legacy(t));
    const r = F.cli(["migrate-ids"]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
    assert.ok(sids.every(F.isMigrated));
  }));
}

module.exports = { locks, deadline };

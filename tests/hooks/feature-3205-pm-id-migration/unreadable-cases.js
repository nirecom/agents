"use strict";
// Unreadable-state-file cases of tests/hooks/feature-3205-pm-id-migration.js (#3205 Step 14). No case markers.
// A state file whose JSON cannot be parsed may be a PM state, so the migration cannot finish while it exists:
// local_done_at, notes_done_at and done_at wait, migrate-ids lists it as a pm-state residue no digest excludes, and
// migration-status counts it (UNREADABLE, PENDING, DONE=0).
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("./fixture");
const { P } = F;

const residueItems = (r) => r.lines.filter((l) => l.startsWith("RESIDUE_ITEM="));
// broken() -> the path of a <uuid>.json state file holding text that is not JSON.
function broken() {
  const file = P.statePath(F.nextSid());
  fs.writeFileSync(file, "{bad");
  return file;
}
// hasUnreadableItem(r, file) — r lists file (its full path, either slash) as an unreadable pm-state residue.
const hasUnreadableItem = (r, file) => residueItems(r).some((l) => {
  const m = /^RESIDUE_ITEM=pm-state (\S+) unreadable loses=pm-id-of-this-pm-state$/.exec(l);
  return Boolean(m) && path.resolve(m[1]).toLowerCase() === path.resolve(file).toLowerCase();
});

function unreadable() {
  test("U1 one unreadable state file keeps local_done_at and done_at unwritten after the automatic migration", () => F.fresh(() => {
    const sid = F.legacy("PM-ur");
    broken();
    F.ensure("auto");
    assert.ok(F.isMigrated(sid), "the readable PM state was not migrated");
    const rec = F.record() || {};
    assert.ok(!rec.local_done_at, `local_done_at written with an unreadable file: ${JSON.stringify(rec)}`);
    assert.ok(!rec.done_at, `done_at written with an unreadable file: ${JSON.stringify(rec)}`);
  }));
  test("U2 migrate-ids lists the unreadable file as a pm-state residue that an approved digest does not exclude", () => F.fresh(() => {
    F.legacy("PM-ud");
    const file = broken();
    const first = F.cli(["migrate-ids"]);
    assert.strictEqual(first.kv.MIGRATE_IDS, "residue", first.out);
    assert.ok(hasUnreadableItem(first, file), first.out);
    const r = F.cli(["migrate-ids", "--approve-residue", String(first.kv.RESIDUE_DIGEST)]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "residue", r.out);
    assert.ok(hasUnreadableItem(r, file), r.out);
    const rec = F.record() || {};
    assert.ok(!rec.done_at && !rec.local_done_at, `the migration finished over an unreadable file: ${JSON.stringify(rec)}`);
  }));
  test("U3 migration-status counts the unreadable file: UNREADABLE=1, PENDING at least 1, DONE=0", () => F.fresh(() => {
    F.legacy("PM-us");
    broken();
    F.cli(["migrate-ids"]);
    const r = F.cli(["migration-status"]);
    assert.strictEqual(r.kv.UNREADABLE, "1", r.out);
    assert.ok(Number(r.kv.PENDING) >= 1, r.out);
    assert.strictEqual(r.kv.DONE, "0", r.out);
  }));
  test("U4 a file that becomes unreadable after done_at turns migration-status back to DONE=0", () => F.fresh(() => {
    F.legacy("PM-ua");
    assert.strictEqual(F.cli(["migrate-ids"]).kv.MIGRATE_IDS, "done");
    assert.strictEqual(F.cli(["migration-status"]).kv.DONE, "1");
    broken();
    const r = F.cli(["migration-status"]);
    assert.strictEqual(r.kv.UNREADABLE, "1", r.out);
    assert.strictEqual(r.kv.DONE, "0", r.out);
  }));
  for (const [label, fix] of [["fixed", (file) => fs.writeFileSync(file, JSON.stringify({}))], ["deleted", (file) => fs.rmSync(file)]]) {
    test(`U5 once the unreadable file is ${label}, migrate-ids finishes: done, DONE=1, UNREADABLE=0`, () => F.fresh(() => {
      F.legacy(`PM-u${label[0]}`);
      const file = broken();
      assert.strictEqual(F.cli(["migrate-ids"]).kv.MIGRATE_IDS, "residue");
      fix(file);
      const r = F.cli(["migrate-ids"]);
      assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
      assert.ok((F.record() || {}).done_at, JSON.stringify(F.record()));
      const st = F.cli(["migration-status"]);
      assert.deepStrictEqual([st.kv.DONE, st.kv.UNREADABLE], ["1", "0"], st.out);
    }));
  }
}

// notesWait — phase B rewrites the notes but leaves notes_done_at unwritten while an unreadable file may be a PM state.
function notesWait() {
  test("U6 phase B keeps notes_done_at unwritten while a state file is unreadable, and writes it once the file is gone", () => F.fresh(() => {
    F.legacy("PM-ub");
    const notes = F.notesSession("PM-ub");
    const file = broken();
    F.ensure("auto");
    assert.ok(F.notesMigrated(notes), `phase B did not rewrite the notes: ${JSON.stringify(P.raw(notes))}`);
    assert.ok(!(F.record() || {}).notes_done_at, `notes_done_at written with an unreadable file: ${JSON.stringify(F.record())}`);
    fs.rmSync(file);
    F.ensure("auto");
    assert.ok((F.record() || {}).notes_done_at, `notes_done_at not written after the file was deleted: ${JSON.stringify(F.record())}`);
  }));
}

module.exports = { unreadable, notesWait };

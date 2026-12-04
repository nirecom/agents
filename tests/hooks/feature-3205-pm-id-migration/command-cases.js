"use strict";
// migrate-ids / migration-status / after-merge cases of tests/hooks/feature-3205-pm-id-migration.js (#3205). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const F = require("./fixture");
const { P } = F;
const W = require("../feature-2941-pm-writer/fixture");

const idOf = (x) => (x && (x.id || (x.pm && x.pm.id))) || null;
const residueItems = (r) => r.lines.filter((l) => l.startsWith("RESIDUE_ITEM="));

function migrateIds() {
  test("C1 migrate-ids lists each residue with what it loses, a 16-hex digest, and no done_at", () => F.fresh(() => {
    F.legacy("PM-cr");
    F.notesSession("PM-nowhere");
    const r = F.cli(["migrate-ids"]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "residue", r.out);
    const items = residueItems(r);
    assert.strictEqual(items.length, 1, r.out);
    assert.match(items[0], /^RESIDUE_ITEM=(notification|owner-record) \S+ PM-nowhere loses=\S/);
    assert.match(String(r.kv.RESIDUE_DIGEST), /^[0-9a-f]{16}$/);
    assert.ok(!(F.record() || {}).done_at, JSON.stringify(F.record()));
  }));
  test("C2 a digest that does not match the current residue excludes nothing", () => F.fresh(() => {
    F.legacy("PM-cd");
    F.notesSession("PM-nowhere");
    const r = F.cli(["migrate-ids", "--approve-residue", "0000000000000000"]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "residue", r.out);
    const rec = F.record() || {};
    assert.ok(!rec.done_at && !rec.excluded, JSON.stringify(rec));
  }));
  test("C3 the approved digest excludes the residue and writes done_at; the excluded tag resolves to no PM", () => F.fresh(() => {
    F.legacy("PM-ca");
    F.notesSession("PM-nowhere");
    const first = F.cli(["migrate-ids"]);
    const r = F.cli(["migrate-ids", "--approve-residue", String(first.kv.RESIDUE_DIGEST)]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
    const rec = F.record() || {};
    assert.ok(rec.done_at, JSON.stringify(rec));
    assert.ok(JSON.stringify(rec.excluded || []).includes("PM-nowhere"), JSON.stringify(rec));
    const got = F.scan().resolvePmRef("PM-nowhere", F.scan().listPmFiles());
    assert.strictEqual(got.pm, null);
  }));
  test("C4 migration-status prints every key, and DONE=1 once done", () => F.fresh(() => {
    F.legacy("PM-cs");
    const before = F.cli(["migration-status"]);
    for (const k of ["LOCAL", "NOTES", "DONE", "MAILBOX_PENDING", "CONFLICT", "RESIDUE", "PENDING"]) assert.ok(k in before.kv, `${k} missing: ${before.out}`);
    assert.strictEqual(before.kv.DONE, "0", before.out);
    assert.strictEqual(F.cli(["migrate-ids"]).kv.MIGRATE_IDS, "done");
    assert.strictEqual(F.cli(["migration-status"]).kv.DONE, "1");
  }));
  test("C5 migrate-ids waits for a held PM lock instead of answering busy", () => F.fresh(async () => {
    const sid = F.legacy("PM-cw");
    F.lockFile(F.pmLockPath(), process.pid, { start_ms: F.liveStart(), token: "held" });
    const t0 = Date.now();
    const child = F.cliAsync(["migrate-ids"]);
    await new Promise((res) => setTimeout(res, 1500));
    fs.rmSync(F.pmLockPath(), { force: true });
    const r = await child;
    assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
    assert.ok(Date.now() - t0 >= 1500);
    assert.ok(F.isMigrated(sid));
  }));
  test("C6 a pm-state residue (CONFLICT) is not excluded by an approved digest; done_at waits until the PM state is fixed", () => F.fresh(() => {
    F.migrated("pm-aaaaaaaaaa", "PM-cc", ["PM-cc"]);
    const twin = F.migrated("pm-bbbbbbbbbb", "PM-cc2", ["PM-cc"]);
    F.legacy("PM-cc");
    const first = F.cli(["migrate-ids"]);
    assert.strictEqual(first.kv.MIGRATE_IDS, "residue", first.out);
    assert.ok(residueItems(first).some((l) => l.startsWith("RESIDUE_ITEM=pm-state ")), first.out);
    const r = F.cli(["migrate-ids", "--approve-residue", String(first.kv.RESIDUE_DIGEST)]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "residue", r.out);
    assert.ok(!(F.record() || {}).done_at, `done_at written over a pm-state residue: ${JSON.stringify(F.record())}`);
    fs.rmSync(P.statePath(twin));
    const again = F.cli(["migrate-ids"]);
    assert.strictEqual(again.kv.MIGRATE_IDS, "done", again.out);
    assert.ok((F.record() || {}).done_at, JSON.stringify(F.record()));
  }));
}

function afterDone() {
  test("A1 an old tag kept in legacy_tags resolves to its PM both before and after done_at", () => F.fresh(() => {
    const sid = F.legacy("PM-al", { retired_tags: ["PM-al0"] });
    F.ensure("auto");
    const id = P.readPm(sid).id;
    const S = F.scan();
    assert.strictEqual(idOf(S.resolvePmRef("PM-al0", S.listPmFiles()).pm), id, "the old tag did not resolve before done_at");
    F.writeRecord(Object.assign({}, F.record(), { done_at: F.T0 }));
    assert.strictEqual(idOf(S.resolvePmRef("PM-al0", S.listPmFiles()).pm), id, "a legacy tag lost its PM after done_at");
    assert.strictEqual(idOf(S.resolvePmRef(id, S.listPmFiles()).pm), id);
  }));
  // The record is written as an approved migrate-ids leaves it; excluded is assumed to list the excluded values.
  test("A2 after done_at a new note's old tag is left as written yet resolves to its PM; only an excluded tag has no destination", () => F.fresh(() => {
    const sid = F.legacy("PM-ad", { retired_tags: ["PM-mbx"] });
    F.seedBox("PM-mbx");
    F.ensure("auto");
    const id = P.readPm(sid).id;
    assert.match(String(id), F.PM_ID_RE);
    F.writeRecord(Object.assign({}, F.record(), { done_at: F.T0, excluded: ["PM-mbx"] }));
    const late = F.notesSession("PM-ad", 4);
    const before = F.bytes(late);
    F.ensure("auto");
    assert.strictEqual(F.bytes(late), before, "a note with an old tag was rewritten after done_at");
    const S = F.scan();
    assert.strictEqual(idOf(S.resolvePmRef("PM-ad", S.listPmFiles()).pm), id, "an old-code note's legacy tag lost its PM");
    assert.strictEqual(S.resolvePmRef("PM-mbx", S.listPmFiles()).pm, null, "an excluded tag still reaches a PM");
  }));
  // The record is written as an approved migrate-ids leaves it. ownersOf is stubbed so the excluded value's owner
  // lookup answers "no owner" without a forge call.
  test("A3 after done_at an old-code to_tag note is filed into its PM id's mailbox; an excluded value reaches no PM's box", () => F.fresh(() => {
    const sid = F.legacy("PM-dl", { retired_tags: ["PM-mbx"] });
    F.seedBox("PM-mbx");
    F.ensure("auto");
    const id = P.readPm(sid).id;
    assert.match(String(id), F.PM_ID_RE);
    F.writeRecord(Object.assign({}, F.record(), { done_at: F.T0, excluded: ["PM-mbx"] }));
    const C = P.load("bin/lib/pm-notify/common.js");
    const settle = P.load("bin/lib/pm-notify/settle.js");
    const realOwners = C.ownersOf;
    C.ownersOf = (refs) => ({ ok: true, answers: refs.map(() => ({ ok: true, owner: null })) });
    try {
      const live = P.raw(F.notesSession("PM-dl", 6)).pm_notifications[0];
      assert.strictEqual(live.to_tag, "PM-dl", "the late note was not written with the old key");
      assert.strictEqual(settle.file(live), id, "an old-code note was not filed under its PM id");
      assert.ok(fs.readFileSync(`${F.boxDir()}/${id}.jsonl`, "utf8").includes(live.id), "the PM id's mailbox lacks the note");
      const gone = P.raw(F.notesSession("PM-mbx", 7)).pm_notifications[0];
      const to = settle.file(gone);
      assert.strictEqual(to, "unassigned", `an excluded value was filed into ${to}`);
      assert.ok(!fs.readFileSync(`${F.boxDir()}/${id}.jsonl`, "utf8").includes(gone.id), "the excluded value's note reached the PM's box");
    } finally {
      C.ownersOf = realOwners;
    }
  }));
}

// rerun() — an explicit migrate-ids after done_at (old code kept writing old keys); the hook path stays quiet (K1).
function rerun() {
  test("R1 migrate-ids after done_at rewrites late old-key notes and an id-less PM state, and keeps done_at", () => F.fresh(() => {
    const sid = F.legacy("PM-ra");
    F.ensure("auto");
    const id = P.readPm(sid).id;
    F.writeRecord(Object.assign({}, F.record(), { done_at: F.T0 }));
    const late = F.notesSession("PM-ra", 5);
    const idless = F.legacy("PM-rb");
    F.ensure("auto");
    assert.ok(!F.notesMigrated(late) && !F.isMigrated(idless), "the hook path rewrote after done_at");
    const r = F.cli(["migrate-ids"]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
    const st = P.raw(late);
    assert.strictEqual(st.pm_notifications[0].to_pm_id, id, JSON.stringify(st.pm_notifications));
    assert.ok(!("to_tag" in st.pm_notifications[0]));
    assert.strictEqual(Object.values(st.pm_owner_records)[0].pm_id, id, JSON.stringify(st.pm_owner_records));
    assert.ok(F.isMigrated(idless), JSON.stringify(P.readPm(idless)));
    assert.strictEqual(P.readPm(idless).name, "PM-rb");
    assert.strictEqual((F.record() || {}).done_at, F.T0, `done_at was overwritten: ${JSON.stringify(F.record())}`);
  }));
  test("R2 PENDING counts late old-key files plus id-less PM states; DONE=0 while it is above 0, DONE=1 again after the re-run", () => F.fresh(() => {
    F.legacy("PM-pa");
    F.ensure("auto");
    F.writeRecord(Object.assign({}, F.record(), { done_at: F.T0 }));
    assert.strictEqual(F.cli(["migration-status"]).kv.DONE, "1");
    F.notesSession("PM-pa", 8);
    const one = F.cli(["migration-status"]);
    assert.strictEqual(one.kv.PENDING, "1", one.out);
    assert.strictEqual(one.kv.DONE, "0", `an old key after done_at still prints DONE=1: ${one.out}`);
    F.legacy("PM-pb");
    const two = F.cli(["migration-status"]);
    assert.strictEqual(two.kv.PENDING, "2", two.out);
    assert.strictEqual(F.cli(["migrate-ids"]).kv.MIGRATE_IDS, "done");
    const after = F.cli(["migration-status"]);
    assert.strictEqual(after.kv.PENDING, "0", after.out);
    assert.strictEqual(after.kv.DONE, "1", after.out);
  }));
  test("R3 a re-run leaves a user-excluded old tag's mailbox in place, and the excluded value resolves to no PM", () => F.fresh(() => {
    const sid = F.migrated("pm-eeeeeeeeee", "PM-rx", ["PM-rx", "PM-exo"]);
    F.seedBox("PM-exo");
    F.writeRecord({ local_done_at: F.T0, notes_done_at: F.T0, done_at: F.T0, excluded: ["PM-exo"] });
    const late = F.notesSession("PM-exo", 9);
    const r = F.cli(["migrate-ids"]);
    assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
    assert.ok(F.boxExists("PM-exo"), "the excluded mailbox was moved");
    assert.ok(!F.boxExists("pm-eeeeeeeeee"), "the excluded mailbox's notes reached the PM id's box");
    assert.strictEqual(P.raw(late).pm_notifications[0].to_tag, "PM-exo", "an excluded value was rewritten to a PM id");
    const S = F.scan();
    assert.strictEqual(S.resolvePmRef("PM-exo", S.listPmFiles()).pm, null, "the excluded value resolves to a PM");
    assert.strictEqual(idOf(S.resolvePmRef("PM-rx", S.listPmFiles()).pm), "pm-eeeeeeeeee");
    assert.strictEqual(P.readPm(sid).id, "pm-eeeeeeeeee");
  }));
}

// afterMerge() — needs the writer fixture (fake gh on PATH, a home checkout of github.com/o/r).
function afterMerge() {
  test("G1 the first /pm-add of an unmigrated PM after the merge is not refused as 'the PM changed'", () => F.fresh(() => {
    const sid = F.legacy("PM-am", { issues: [8500] });
    const r = W.write(sid, P.wrapped("pm-add", "#8501 after the merge"));
    assert.ok(!W.blocked(r) && !r.threw, W.brief(r));
    assert.ok(!/PM changed/i.test(JSON.stringify(r)), W.brief(r));
    const pm = P.readPm(sid);
    assert.deepStrictEqual(W.nums(pm).sort(), [8500, 8501]);
    assert.match(String(pm.id), F.PM_ID_RE);
  }));
}

module.exports = { migrateIds, afterDone, rerun, afterMerge };

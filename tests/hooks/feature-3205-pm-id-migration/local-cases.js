"use strict";
// Phase A / phase B cases of tests/hooks/feature-3205-pm-id-migration.js (#3205). No case markers.
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { test } = require("node:test");
const F = require("./fixture");
const { P } = F;

const idOf = (sid) => (P.readPm(sid) || {}).id;
const brief = (sid) => JSON.stringify(P.readPm(sid));

// withBytes(pick, fn) — crypto.randomBytes answers pick(callIndex) filled to the asked size while fn runs.
function withBytes(pick, fn) {
  const real = crypto.randomBytes;
  let i = 0;
  crypto.randomBytes = (size) => Buffer.alloc(size, pick(i++));
  try { return fn(); } finally { crypto.randomBytes = real; }
}
// zeroId() -> the id the migration draws first when every random byte is 0 (read back from a throwaway dir).
const zeroId = () => F.fresh(() => {
  const sid = F.legacy("PM-probe");
  withBytes(() => 0, () => F.ensure("auto"));
  return idOf(sid);
});

function phaseA() {
  test("M1 a legacy PM gets an id, its tag becomes the name, and its mailbox moves to the id", () => F.fresh(() => {
    const sid = F.legacy("PM-old", { retired_tags: [] });
    F.seedBox("PM-old");
    F.ensure("auto");
    const pm = P.readPm(sid);
    assert.match(String(pm.id), F.PM_ID_RE, brief(sid));
    assert.strictEqual(pm.name, "PM-old");
    assert.ok(Array.isArray(pm.legacy_tags) && pm.legacy_tags.includes("PM-old"), brief(sid));
    for (const k of ["tag", "retired_tags", "rename_pending"]) assert.ok(!(k in pm), `${k} is left: ${brief(sid)}`);
    assert.ok(!F.boxExists("PM-old") && F.boxExists(pm.id), "the mailbox did not move to the id");
    const rec = F.record();
    assert.ok(rec && rec.version === 1 && typeof rec.local_done_at === "string", JSON.stringify(rec));
  }));
  test("M2 a second run changes nothing (idempotent)", () => F.fresh(() => {
    const a = F.legacy("PM-idem");
    F.ensure("auto");
    const once = F.bytes(a);
    F.ensure("auto");
    F.ensure("full");
    assert.strictEqual(F.bytes(a), once);
  }));
  test("M3 a retry after a partial migration reuses the group's id", () => F.fresh(() => {
    const done = F.migrated("pm-abcdefghij", "PM-part", ["PM-part"]);
    const left = F.legacy("PM-part", { archived_at: "2026-11-30T00:00:00.000Z" });
    F.ensure("auto");
    assert.strictEqual(idOf(left), "pm-abcdefghij", brief(left));
    assert.strictEqual(idOf(done), "pm-abcdefghij");
  }));
  test("M4 rename_pending and retired_tags are absorbed: the suspected old generation folds into one PM id", () => F.fresh(() => {
    const old = F.legacy("PM-g", { rename_pending: { from: "PM-g", to: "PM-h" }, archived_at: "2026-11-20T00:00:00.000Z" });
    const cur = F.legacy("PM-h", { retired_tags: ["PM-g"], upstream_session_id: old });
    F.ensure("auto");
    assert.ok(F.isMigrated(old) && F.isMigrated(cur), `${brief(old)} ${brief(cur)}`);
    assert.strictEqual(idOf(old), idOf(cur), "the two generations got different ids");
    for (const sid of [old, cur]) {
      const tags = (P.readPm(sid).legacy_tags || []).map((t) => t.toLowerCase()).sort();
      assert.deepStrictEqual(tags, ["pm-g", "pm-h"], brief(sid));
      assert.ok(!("rename_pending" in P.readPm(sid)) && !("retired_tags" in P.readPm(sid)), brief(sid));
    }
    const ids = new Set(F.scan().listPmFiles().map((e) => (e.pm || e).id));
    assert.strictEqual(ids.size, 1, `listPmFiles ids: ${[...ids]}`);
  }));
  test("M5 a name does not join groups: a legacy tag equal to another PM's name gets its own id", () => F.fresh(() => {
    const x = F.migrated("pm-aaaaaaaaaa", "PM-n", ["PM-q"]);
    const y = F.legacy("PM-n");
    F.ensure("auto");
    assert.ok(F.isMigrated(y), brief(y));
    assert.notStrictEqual(idOf(y), idOf(x));
  }));
  test("M6 a failed mailbox move counts as MAILBOX_PENDING and keeps local_done_at unwritten", () => F.fresh(() => {
    const sid = F.legacy("PM-mbx");
    F.seedBox("PM-mbx");
    F.ensure("auto");
    assert.ok(F.isMigrated(sid), "the PM state itself is still migrated");
    assert.ok(F.boxExists("PM-mbx"), "the box was dropped");
    assert.ok(!(F.record() || {}).local_done_at, JSON.stringify(F.record()));
    const st = F.cli(["migration-status"]);
    assert.strictEqual(st.kv.MAILBOX_PENDING, "1", st.out);
  }));
  test("M7 a group with two ids is CONFLICT and left unwritten", () => F.fresh(() => {
    F.migrated("pm-aaaaaaaaaa", "PM-c", ["PM-c"]);
    F.migrated("pm-bbbbbbbbbb", "PM-c2", ["PM-c"]);
    const z = F.legacy("PM-c");
    const before = F.bytes(z);
    F.ensure("auto");
    assert.strictEqual(F.bytes(z), before);
    assert.ok(!(F.record() || {}).local_done_at);
    const st = F.cli(["migration-status"]);
    assert.strictEqual(st.kv.CONFLICT, "1", st.out);
  }));
  test("M8 an id-shaped old tag is an ordinary name: the PM gets an id, the old tag becomes its name, and a re-run finds no CONFLICT", () => F.fresh(() => {
    const y = F.legacy("pm-cccccccccc");
    F.ensure("auto");
    const pm = P.readPm(y);
    assert.match(String(pm.id), F.PM_ID_RE, brief(y));
    assert.strictEqual(pm.name, "pm-cccccccccc", brief(y));
    assert.ok((pm.legacy_tags || []).includes("pm-cccccccccc"), brief(y));
    assert.strictEqual(F.cli(["migrate-ids"]).kv.MIGRATE_IDS, "done");
    const st = F.cli(["migration-status"]);
    assert.strictEqual(st.kv.CONFLICT, "0", st.out);
    assert.strictEqual(idOf(y), pm.id, "the re-run changed the PM id");
  }));
  test("M9 an id drawn for a group that equals an existing PM id is drawn again, and the new id is stored", () => {
    const x = zeroId();
    assert.match(String(x), F.PM_ID_RE, "the probe migration drew no id");
    F.fresh(() => {
      const holder = F.migrated(x, "PM-holder", ["PM-holder"]);
      const sid = F.legacy("PM-drawn");
      withBytes((i) => (i === 0 ? 0 : 7), () => F.ensure("auto"));
      assert.ok(F.isMigrated(sid), brief(sid));
      assert.notStrictEqual(idOf(sid).toLowerCase(), x.toLowerCase(), "the colliding id was stored");
      assert.strictEqual(idOf(holder), x, "the existing PM's id changed");
      assert.ok((F.record() || {}).local_done_at, JSON.stringify(F.record()));
    });
  });
  test("M10 two new groups of one run that draw the same first candidate still get different ids", () => F.fresh(() => {
    const a = F.legacy("PM-twa");
    const b = F.legacy("PM-twb");
    let draws = 0;
    withBytes((i) => { draws = i + 1; return i < 2 ? 0 : 7; }, () => F.ensure("auto"));
    assert.ok(F.isMigrated(a) && F.isMigrated(b), `${brief(a)} ${brief(b)}`);
    assert.ok(draws >= 3, `the second group never drew again after the shared candidate (draws=${draws})`);
    assert.notStrictEqual(idOf(a).toLowerCase(), idOf(b).toLowerCase(), "two groups share one PM id");
  }));
  test("M11 an unmigrated old tag spelled like another PM's id does not join that PM: each keeps its own id", () => F.fresh(() => {
    const x = F.migrated("pm-aaaaaaaaaa", "PM-idholder", ["PM-idholder"]);
    const y = F.legacy("pm-aaaaaaaaaa");
    const L = P.load("hooks/lib/temporary-migrations/pm-id-split/local.js");
    const groups = L.groupsOf(F.scan().listPmFilesRaw());
    assert.strictEqual(groups.length, 2, `the old tag joined the id holder: ${JSON.stringify(groups.map((g) => g.members.map((e) => e.session_id)))}`);
    F.ensure("auto");
    assert.strictEqual(idOf(x), "pm-aaaaaaaaaa", brief(x));
    assert.match(String(idOf(y)), F.PM_ID_RE, brief(y));
    assert.notStrictEqual(idOf(y).toLowerCase(), "pm-aaaaaaaaaa", `two PMs share one PM id: ${brief(y)}`);
    assert.strictEqual(P.readPm(y).name, "pm-aaaaaaaaaa", brief(y));
    assert.deepStrictEqual(P.readPm(x).legacy_tags, ["PM-idholder"], brief(x));
    assert.ok((F.record() || {}).local_done_at, `left as CONFLICT: ${JSON.stringify(F.record())}`);
  }));
}

function phaseB() {
  test("B1 phase B rewrites the old keys of notes files to the PM id and leaves other files alone", () => F.fresh(() => {
    const pmSid = F.legacy("PM-nb");
    const notes = F.notesSession("PM-nb");
    const plain = F.nextSid();
    P.seedState(plain);
    const plainBytes = F.bytes(plain);
    F.ensure("auto");
    const id = idOf(pmSid);
    const st = P.raw(notes);
    assert.strictEqual(st.pm_notifications[0].to_pm_id, id, JSON.stringify(st.pm_notifications));
    assert.ok(!("to_tag" in st.pm_notifications[0]));
    const rec = Object.values(st.pm_owner_records)[0];
    assert.strictEqual(rec.pm_id, id, JSON.stringify(rec));
    assert.ok(!("tag" in rec));
    assert.strictEqual(F.bytes(plain), plainBytes, "a file with no notes was rewritten");
    const r = F.record();
    assert.ok(r.local_done_at && r.notes_done_at && r.done_at, JSON.stringify(r));
  }));
  test("B2 a value with no PM is RESIDUE, and notes_done_at stays unwritten", () => F.fresh(() => {
    F.legacy("PM-rb");
    const s = F.notesSession("PM-nowhere");
    F.ensure("auto");
    assert.ok(!(F.record() || {}).notes_done_at, JSON.stringify(F.record()));
    assert.ok(!F.notesMigrated(s));
    assert.strictEqual(F.cli(["migration-status"]).kv.RESIDUE, "1");
  }));
  test("B3 notes_done_at is written only when the re-scan inside the PM lock still finds nothing left", () => F.fresh(() => {
    F.legacy("PM-rs");
    const target = F.notesSession("PM-rs");
    const late = F.nextSid();
    P.seedState(late);
    let injected = false;
    // An old-code session writes an old tag after phase B has rewritten its targets.
    F.withRenameHook((to) => {
      if (injected || !to.endsWith(`${target}.json`) || !F.notesMigrated(target)) return;
      injected = true;
      const st = P.raw(late);
      st.pm_notifications = [{ id: "late-note", point: "start", issue: "o/r#2", at: F.T0, from_session: late, result: "undelivered", to_tag: "PM-rs" }];
      P.writeRaw(late, st);
    }, () => F.ensure("auto"));
    assert.ok(injected, "phase B never rewrote the notes file");
    assert.ok(!(F.record() || {}).notes_done_at, `the late old-tag note was missed: ${JSON.stringify(F.record())}`);
    F.ensure("auto");
    assert.ok(P.raw(late).pm_notifications[0].to_pm_id, JSON.stringify(P.raw(late)));
    assert.ok((F.record() || {}).notes_done_at, "the next run did not finish");
  }));
  test("B4 an old tag written back into a rewritten notes file is caught by the re-scan under the same PM lock", () => F.fresh(() => {
    F.legacy("PM-rw");
    const target = F.notesSession("PM-rw");
    let injected = false;
    const recordLocked = [];
    F.withRenameHook((to) => {
      if (to.endsWith("pm-id-migration.json")) { recordLocked.push(fs.existsSync(F.pmLockPath())); return; }
      if (injected || !to.endsWith(`${target}.json`) || !F.notesMigrated(target)) return;
      injected = true;
      const st = P.raw(target);
      st.pm_notifications.push({ id: "back-note", point: "start", issue: "o/r#3", at: F.T0, from_session: target, result: "undelivered", to_tag: "PM-rw" });
      P.writeRaw(target, st);
    }, () => F.ensure("auto"));
    assert.ok(injected, "phase B never rewrote the notes file");
    assert.ok(!(F.record() || {}).notes_done_at, `the written-back old tag was missed: ${JSON.stringify(F.record())}`);
    assert.ok(recordLocked.every(Boolean), "the record was written outside the PM lock");
  }));
  // A record holding both keys: the new key was written by new code, so its value differs from the map's on purpose.
  const both = () => ({
    pm_notifications: [{ id: "n1", to_tag: "PM-bk", to_pm_id: "pm-newernote", tag: "PM-bk", pm_id: "pm-newertag" }],
    pm_owner_records: { "o/r#1": { tag: "PM-bk", pm_id: "pm-newerownr", at: F.T0 } },
  });
  test("B5 with a map, a record holding both old and new keys loses the old key and keeps the new value", () => {
    const N = P.load("hooks/lib/temporary-migrations/pm-id-split/notes.js");
    const st = both();
    const r = N.convert(st, new Map([["pm-bk", "pm-aaaaaaaaaa"]]));
    assert.deepStrictEqual(r, { changed: true, residue: [] });
    assert.deepStrictEqual(st.pm_notifications[0], { id: "n1", to_pm_id: "pm-newernote", pm_id: "pm-newertag" });
    assert.deepStrictEqual(st.pm_owner_records["o/r#1"], { pm_id: "pm-newerownr", at: F.T0 });
  });
  test("B6 with a null map, every old key is reported as a residue and nothing is rewritten", () => {
    const N = P.load("hooks/lib/temporary-migrations/pm-id-split/notes.js");
    const st = both();
    const r = N.convert(st, null);
    assert.strictEqual(r.changed, false);
    assert.deepStrictEqual(r.residue, [
      { kind: "notification", value: "PM-bk" },
      { kind: "notification", value: "PM-bk" },
      { kind: "owner-record", value: "PM-bk" },
    ]);
    assert.deepStrictEqual(st, both());
  });
}

module.exports = { phaseA, phaseB };

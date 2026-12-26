"use strict";
// Fragment of tests/bin/feature-2708-candidate-store.js: the arguments the store takes, the names it
// reads and writes under its directory, what a repair reports, and what opening does to temp files.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("./fixture");

const seeded = () => F.world({
  issues: { 7: F.row(), 8: F.row() }, surveys: { "sv-1": F.survey([7, 8]) }, candidates: [F.candidate(7), F.candidate(8)],
});

function badArguments() {
  for (const repo of [undefined, "", "owner", "owner/name/more", "owner/na me", "/name"]) {
    test(`arguments: a repo of ${JSON.stringify(repo)} is no store`, () => {
      F.store();
      const storeDir = path.join(F.TMP, "bad-repo");
      assert.throws(() => F.store().openStore({ storeDir, repo, session: F.SID }, F.io(F.NOW)), /owner\/name/);
      assert.ok(!fs.existsSync(storeDir), "no directory is made");
    });
  }

  test("arguments: what is no issue number is refused before anything is read or written", () => {
    const w = seeded();
    const s = w.open();
    const before = w.bytes();
    for (const n of [0, -7, 7.5, "x", "../state", null, undefined]) {
      for (const call of [() => s.candidate(n), () => s.revision(n), () => s.ingestOne(n, null, { candidate: F.tier1(7) }, F.TIER1)]) {
        assert.throws(call, /issue number/, `${n}`);
      }
    }
    assert.deepStrictEqual(w.bytes(), before);
    assert.strictEqual(s.candidate("7").number, 7, "a number written as text is one (control)");
  });
}

function fileNames() {
  test("files: candidates come in issue order, and a file set aside is no candidate", () => {
    const w = F.world({ candidates: [10, 7, 9].map((n) => F.candidate(n)) });
    w.write("candidates/7.json.broken-1", F.candidate(7));
    assert.deepStrictEqual(w.open().candidates().map((c) => c.number), [7, 9, 10]);
  });

  for (const rel of ["state.json", "candidates/7.json"]) {
    test(`files: ${rel} that cannot be read is not taken for an absent one`, () => {
      const w = F.world({ empty: rel === "state.json", candidates: [] });
      F.store();
      fs.mkdirSync(w.at(rel), { recursive: true }); // a directory of that name: reading it fails, and not as "absent"
      let out;
      try {
        out = w.openRaw();
      } catch (e) {
        assert.ok(e.code && e.code !== "ENOENT", `the read error comes through: ${e.message}`);
        return;
      }
      assert.strictEqual(out.ok, false, "the store does not open");
    });
  }
}

function moves() {
  test("files: the moves of a survey are kept while it is open, and go when it is closed or expires", () => {
    const w = F.world();
    const s = w.open();
    const left = () => Object.keys(w.bytes()).filter((f) => f.startsWith("surveys/"));
    const begin = (id, over, options) => {
      const out = s.beginSurvey({ id, ...F.survey([7], over) }, options);
      F.accepted(out, id);
      return out.moves_file;
    };
    const first = begin("sv-1", {}, { movesText: "old\tnew\n" });
    begin("sv-2", { started_at: F.iso(F.NOW - 5 * F.HOUR) }, { movesText: "a\tb\n" });
    assert.strictEqual(begin("sv-3", {}), null, "without moves there is no file");
    assert.strictEqual(path.resolve(first), path.resolve(w.at("surveys/sv-1.moves.tsv")));
    assert.strictEqual(fs.readFileSync(first, "utf8"), "old\tnew\n");
    assert.deepStrictEqual(left(), ["surveys/sv-1.moves.tsv", "surveys/sv-2.moves.tsv"]);
    F.accepted(s.expire(), "expire");
    assert.deepStrictEqual(left(), ["surveys/sv-1.moves.tsv"], "only the expired survey's file is gone");
    F.accepted(s.closeSurvey("sv-1"), "close");
    assert.deepStrictEqual(left(), []);
  });
}

function repairReport() {
  test("repair: every broken file is reported, and a lost candidate moves its issue's mark", () => {
    const w = seeded();
    w.write("candidates/7.json", "{");
    const one = w.openRaw().repair();
    F.accepted(one, "one file");
    assert.deepStrictEqual([one.action, one.files], ["replaced", [`candidates/7.json.broken-${F.NOW}`]]);
    const s = w.open();
    assert.ok(s.revision(7) && s.revision(7) !== "rev-1", "a reader of the lost candidate has to ask again");
    assert.strictEqual(s.revision(8), "rev-1", "the sound one keeps its mark");

    const all = seeded();
    for (const rel of ["state.json", "candidates/7.json", "candidates/8.json"]) all.write(rel, "{");
    const out = all.openRaw().repair();
    assert.deepStrictEqual([...out.files].sort(), ["candidates/7.json", "candidates/8.json", "state.json"].map((f) => `${f}.broken-${F.NOW}`));
    assert.deepStrictEqual(all.open().candidates(), []);

    const sound = seeded().open().repair();
    assert.deepStrictEqual([sound.ok, sound.action, sound.files], [true, "kept", []]);
  });
}

function writesRefused() {
  for (const rel of ["state.json", "candidates/7.json"]) {
    test(`write: ${rel} that broke after the store was opened stops the write`, () => {
      const w = seeded();
      const s = w.open();
      w.write(rel, "{");
      const before = w.bytes();
      const out = s.ingestOne(7, "rev-1", { candidate: F.tier1(7) }, F.TIER1);
      F.refused(out, "broken", rel);
      assert.strictEqual(path.basename(String(out.file)), path.basename(rel), "names the file");
      assert.deepStrictEqual(w.bytes(), before, "nothing is written");
    });
  }

  test("write: a change that changes nothing makes no file", () => {
    const w = F.world({ empty: true });
    const out = w.open().expire();
    assert.deepStrictEqual([out.ok, out.action], [true, "kept"]);
    assert.deepStrictEqual(w.bytes(), {});
  });
}

function startup() {
  const withLeftover = () => {
    const w = seeded();
    w.write("candidates/7.json.999.1.tmp", '{"half');
    return w;
  };

  const withBroken = () => {
    const w = seeded();
    w.write("candidates/7.json", "{");
    return w;
  };
  // Every name on disk, the lock and empty directories included; null: there is no store at all.
  const names = (w) => (fs.existsSync(w.storeDir) ? fs.readdirSync(w.storeDir, { recursive: true }).map(String).sort() : null);
  const READS = ["state", "candidate", "candidates", "revision"];
  const DRY = [
    { name: "a store with the temp file of a killed writer", make: withLeftover, ok: true, numbers: [7, 8], writes: 12 },
    { name: "a store that does not exist yet", make: () => F.world({ empty: true }), ok: true, numbers: [], writes: 12 },
    { name: "a broken store", make: withBroken, ok: false, writes: 1 },
  ];
  for (const c of DRY) {
    test(`open, dry run: ${c.name} can be read, and every write throws and leaves no trace`, () => {
      const w = c.make();
      const before = [names(w), w.bytes()];
      const s = F.store().openStore({ storeDir: w.storeDir, repo: F.REPO, session: F.SID, dryRun: true }, F.io(F.NOW));
      assert.strictEqual(s.ok, c.ok);
      if (c.ok) assert.deepStrictEqual(s.candidates().map((x) => x.number), c.numbers, "the store is readable");
      const writes = Object.keys(s).filter((k) => typeof s[k] === "function" && !READS.includes(k));
      assert.ok(writes.includes("repair") && writes.length >= c.writes, `the writes: ${writes}`);
      for (const k of writes) assert.throws(() => s[k](), /read-only/, k);
      assert.deepStrictEqual([names(w), w.bytes()], before);
    });
  }

  test("open: a temp file of a writer that holds the lock stays, and the store does not open", () => {
    const w = withLeftover();
    F.store();
    const holder = F.holdLock(w);
    const before = w.bytes();
    const { out } = F.onFakeClock(() => w.openRaw());
    assert.deepStrictEqual([out.ok, out.reason], [false, "lock-timeout"]);
    assert.deepStrictEqual(w.bytes(), before);
    assert.strictEqual(fs.readFileSync(w.at("store.lock"), "utf8"), holder);
    fs.rmSync(w.at("store.lock"));
    w.open();
    assert.ok(!("candidates/7.json.999.1.tmp" in w.bytes()), "removed once the lock is free (control)");
  });
}

module.exports = { badArguments, fileNames, moves, repairReport, writesRefused, startup };

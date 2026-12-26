"use strict";
// Fragment of tests/bin/feature-2708-candidate-store.js: what the store does when Windows refuses to
// rename, read or delete a file that another process holds open. The refusals come from a replaced
// fs function on a fake clock, so no case depends on a race or on real waiting.
// Which platform and errno are retried is checked by feature-3094-rename-retry.js, not here.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("./fixture");

const CANDIDATE = "candidates/7.json";
const seeded = () => F.world({ issues: { 7: F.row() }, surveys: { "sv-1": F.survey([7]) }, candidates: [F.candidate(7)] });
const save = (s) => s.ingestOne(7, "rev-1", { candidate: F.candidate(7, { survey_id: "sv-1", comment: "new" }) }, F.SEMANTIC);
const markStale = (s) => s.markStale(7, "rev-1", "gone");
const repair = (s) => s.repair();

// Runs fn with fs[name] replaced by make(the real one), on a platform that says win32.
function withFs(name, make, fn) {
  const real = fs[name];
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  fs[name] = make(real);
  try {
    return F.onFakeClock(fn).out;
  } finally {
    fs[name] = real;
    Object.defineProperty(process, "platform", platform);
  }
}

// The first `times` calls of fs[name] whose argument `arg` is `file` throw `error`; the rest are real.
function refusing({ name, arg, file, code, times }) {
  const error = Object.assign(new Error(`${code}: stub`), { code });
  const seen = { refused: 0, passed: 0 };
  const make = (real) => (...args) => {
    if (path.resolve(String(args[arg])) !== path.resolve(file)) return real(...args);
    if (seen.refused < times) {
      seen.refused++;
      throw error;
    }
    seen.passed++;
    return real(...args);
  };
  return { error, seen, run: (fn) => withFs(name, make, fn) };
}

function thrownBy(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return null;
}

const changedFiles = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => before[f] !== after[f]).sort();
const noTmp = (w) => assert.deepStrictEqual(Object.keys(w.bytes()).filter((f) => f.endsWith(".tmp")), [], "no temp file is left");
const noLock = (w) => assert.deepStrictEqual(fs.readdirSync(w.dir).filter((f) => f.startsWith("store.lock")), [], "the lock is released");

function saved(w, out) {
  F.accepted(out, "the write");
  const s = w.open();
  assert.deepStrictEqual([s.candidate(7).comment, s.revision(7)], ["new", out.revision]);
}

function deleted(w, out) {
  F.accepted(out, "the write");
  assert.strictEqual(out.action, "deleted");
  assert.ok(!fs.existsSync(w.at(CANDIDATE)), "the candidate file is gone");
  assert.strictEqual(w.open().revision(7), out.revision);
}

function setAside(w, out) {
  F.accepted(out, "the repair");
  assert.strictEqual(out.files.length, 1, "one file is set aside");
  assert.strictEqual(fs.readFileSync(w.at(out.files[0]), "utf8"), "{", "with its bytes");
  w.open();
}

// `arg` 0: `rel` is moved away; 1: `rel` is replaced. `changed`: what a lasting refusal leaves changed.
// state.json is saved first, so a later refusal leaves a new revision on the old candidate.
const FROM = 0;
const TO = 1;
const REPLACED = [
  { name: "replacing state.json", arg: TO, rel: "state.json", act: save, check: saved, changed: [] },
  { name: "replacing a candidate", arg: TO, rel: CANDIDATE, act: save, check: saved, changed: ["state.json"] },
];
const REMOVED = [{ name: "deleting a candidate", arg: FROM, rel: CANDIDATE, act: markStale, check: deleted, changed: ["state.json"] }];
const REPAIRED = [
  { name: "repair of state.json", arg: FROM, rel: "state.json", broken: true, act: repair, check: setAside, changed: [] },
  { name: "repair of a candidate", arg: FROM, rel: CANDIDATE, broken: true, act: repair, check: setAside, changed: ["state.json"] },
];

function start(c, times) {
  const w = seeded();
  if (c.broken) w.write(c.rel, "{");
  const s = c.broken ? w.openRaw() : w.open();
  return { w, s, stub: refusing({ name: "renameSync", arg: c.arg, file: w.at(c.rel), code: "EPERM", times }) };
}

function renameCases(rows) {
  for (const c of rows) {
    test(`rename: ${c.name} succeeds when its first rename is refused`, () => {
      const { w, s, stub } = start(c, 1);
      const out = stub.run(() => c.act(s));
      assert.deepStrictEqual(stub.seen, { refused: 1, passed: 1 }, "one refusal, one retry");
      noTmp(w); // first: check opens the store again, which sweeps temp files
      noLock(w);
      c.check(w, out);
    });

    test(`rename: ${c.name} throws the original error when the refusal lasts`, () => {
      const { w, s, stub } = start(c, Infinity);
      const before = w.bytes();
      assert.strictEqual(thrownBy(() => stub.run(() => c.act(s))), stub.error);
      assert.ok(stub.seen.refused > 1, "it was retried");
      const after = w.bytes();
      assert.deepStrictEqual(changedFiles(before, after), c.changed, "changed files");
      if (c.changed.length > 0) assert.notStrictEqual(JSON.parse(after["state.json"]).issues[7].revision, "rev-1", "a new revision");
      noLock(w);
    });
  }
}

const replaced = () => renameCases(REPLACED);
const repaired = () => renameCases(REPAIRED);

function removed() {
  renameCases(REMOVED);

  test("delete: the candidate is never deleted under its own name", () => {
    const w = seeded();
    const s = w.open();
    const names = [];
    const record = (real) => (file, ...rest) => {
      names.push(path.basename(String(file)));
      return real(file, ...rest);
    };
    const out = withFs("rmSync", record, () => withFs("unlinkSync", record, () => markStale(s)));
    deleted(w, out);
    const own = names.filter((n) => n.startsWith("7.json"));
    assert.ok(own.length > 0 && own.every((n) => /^7\.json\..+\.tmp$/.test(n)), `deleted names: ${names}`);
  });
}

const READERS = [
  { name: "opening the store", act: (_s, w) => w.openRaw() },
  { name: "reading the candidate", act: (s) => s.candidate(7) },
  { name: "listing the candidates", act: (s) => s.candidates() },
  { name: "a write", act: save },
  { name: "repair", act: repair },
];

function unreadable() {
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    for (const c of READERS) {
      test(`read: ${c.name} throws when the candidate file answers ${code}, neither absent nor broken`, () => {
        const w = seeded();
        const s = w.open();
        const before = w.bytes();
        const stub = refusing({ name: "readFileSync", arg: 0, file: w.at(CANDIDATE), code, times: Infinity });
        assert.strictEqual(thrownBy(() => stub.run(() => c.act(s, w))), stub.error);
        assert.deepStrictEqual(w.bytes(), before, "nothing is written or set aside");
        noLock(w);
      });
    }
  }
}

module.exports = { replaced, removed, repaired, unreadable };

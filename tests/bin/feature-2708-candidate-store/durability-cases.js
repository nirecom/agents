"use strict";
// Fragment of tests/bin/feature-2708-candidate-store.js: broken files and repair, a writer killed
// halfway, a lock nobody releases, writers in several processes, and one directory per repo.
// No case waits in real time: a lock's age is set by utimes and the lock wait runs on a fake clock.

const assert = require("node:assert");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("./fixture");

const CHILD = path.join(__dirname, "writer-child.js");
const seeded = (extra = {}) => F.world({
  issues: { 7: F.row(), 8: F.row() }, surveys: { "sv-1": F.survey([7, 8]) }, candidates: [F.candidate(7), F.candidate(8)], ...extra,
});

const BROKEN = [
  { name: "state.json cut off", rel: "state.json", text: '{"schema_version":1,"repo":"own' },
  { name: "state.json empty", rel: "state.json", text: "" },
  { name: "a candidate cut off", rel: "candidates/7.json", text: '{"schema_version":1,"number":7,' },
  { name: "a candidate empty", rel: "candidates/7.json", text: "" },
  { name: "state.json holding null", rel: "state.json", text: "null" },
  { name: "state.json of another schema version", rel: "state.json", text: '{"schema_version":2,"issues":{},"surveys":{},"presentations":{}}' },
  { name: "state.json without its tables", rel: "state.json", text: '{"schema_version":1}' },
  { name: "state.json with a list for a table", rel: "state.json", text: '{"schema_version":1,"issues":{},"surveys":[],"presentations":{}}' },
  { name: "a candidate holding a list", rel: "candidates/7.json", text: "[]" },
  { name: "a candidate of another schema version", rel: "candidates/7.json", text: '{"schema_version":2,"number":7,"state":"pending"}' },
];

function broken() {
  for (const c of BROKEN) {
    test(`broken: ${c.name} stops the store and is not read as absent`, () => {
      const w = seeded();
      w.open();
      w.write(c.rel, c.text);
      const before = w.bytes();
      const out = w.openRaw();
      assert.deepStrictEqual([out.ok, out.reason], [false, "broken"], c.name);
      assert.strictEqual(path.basename(String(out.file)), path.basename(c.rel), `${c.name}: names the file`);
      assert.deepStrictEqual(w.bytes(), before, `${c.name}: nothing is written`);
    });
  }
}

function repair() {
  for (const c of BROKEN) {
    test(`repair: ${c.name} is kept under another name and the store opens again`, () => {
      const w = seeded();
      w.write(c.rel, c.text);
      const handle = w.openRaw();
      assert.strictEqual(typeof handle.repair, "function", `${c.name}: the broken store's handle can repair`);
      handle.repair();
      const dir = path.dirname(w.at(c.rel));
      const kept = fs.readdirSync(dir).filter((f) => f.startsWith(`${path.basename(c.rel)}.broken-`));
      assert.strictEqual(kept.length, 1, `${c.name}: one kept file, got ${kept}`);
      assert.match(kept[0], /\.json\.broken-\d+$/, c.name);
      assert.strictEqual(fs.readFileSync(path.join(dir, kept[0]), "utf8"), c.text, `${c.name}: the original bytes`);
      const s = w.open();
      assert.strictEqual(s.candidate(8).state, "pending", `${c.name}: the sound candidate stays`);
      if (c.rel !== "state.json") {
        assert.strictEqual(s.candidate(7), null, `${c.name}: the broken candidate is gone`);
        assert.deepStrictEqual(F.issueRow(s, 7).last_deep, F.row().last_deep, `${c.name}: the dates stay`);
      }
    });
  }

  test("repair: results and answers that belong to the lost state are refused", () => {
    const w = seeded();
    const { token } = w.open().present([{ number: 8, category: "1", revision: "rev-1", fingerprint: "fp-1" }]);
    w.write("state.json", "{");
    const handle = w.openRaw();
    assert.strictEqual(typeof handle.repair, "function", "the broken store's handle can repair");
    handle.repair();
    const s = w.open();
    assert.deepStrictEqual(s.state().surveys, {}, "no survey is left");
    const before = w.bytes();
    F.refused(s.ingestOne(7, s.revision(7), { valid: true }, F.SEMANTIC), "survey-closed", "survey from before the repair");
    F.refused(s.decide({ token, category: "1", approve: [8], decline: [] }), "token-mismatch", "screen from before the repair");
    assert.deepStrictEqual(w.bytes(), before);
  });

  test("repair: a sound store is left as it is", () => {
    const w = seeded();
    const before = w.bytes();
    w.open().repair();
    assert.deepStrictEqual(w.bytes(), before);
  });
}

const tmps = (w) => Object.keys(w.bytes()).filter((f) => f.endsWith(".tmp"));

function killed() {
  test("tmp: leftovers beside both kinds of file are removed on the next start, the real files stay", () => {
    const w = seeded();
    const before = w.bytes();
    w.write("state.json.999.1.tmp", '{"half');
    w.write("candidates/7.json.999.1.tmp", '{"half');
    assert.strictEqual(tmps(w).length, 2, "control");
    w.open();
    assert.deepStrictEqual(w.bytes(), before);
  });

  for (const killAt of [1, 2]) {
    test(`kill: a writer killed at file ${killAt} of a replacement leaves a store that still works`, () => {
      F.store();
      const w = seeded();
      const specFile = path.join(F.TMP, `kill-${killAt}.json`);
      const next = F.candidate(7, { survey_id: "sv-1", comment: "from the killed writer" });
      fs.writeFileSync(specFile, JSON.stringify({
        mode: "kill", killAt, source: path.join(F.ROOT, F.SOURCE), storeDir: w.storeDir, repo: F.REPO, session: F.SID, now: F.NOW,
        number: 7, revision: "rev-1", result: { candidate: next }, meta: F.SEMANTIC,
      }));
      const child = spawnSync(process.execPath, [CHILD, specFile], { encoding: "utf8", timeout: 30000 });
      assert.ok(child.status !== 0 && child.stdout === "" && child.stderr === "", `the writer died halfway: ${child.stdout}${child.stderr}`);
      assert.strictEqual(tmps(w).length, 1, "the killed writer left its temp file");
      const lock = w.at("store.lock");
      assert.ok(fs.existsSync(lock), "the killed writer held the lock");
      const hourAgo = Date.now() / 1000 - 3600;
      fs.utimesSync(lock, hourAgo, hourAgo);

      const s = w.open();
      assert.deepStrictEqual(tmps(w), [], "no temp file is left");
      if (s.revision(7) === "rev-1") assert.strictEqual(s.candidate(7).comment, "comment", "a changed candidate always has a new revision");
      F.accepted(s.ingestOne(7, s.revision(7), { candidate: { ...next, comment: "after" } }, F.TIER1), "the next write");
      assert.strictEqual(w.open().candidate(7).comment, "after");
      assert.ok(!fs.existsSync(lock), "the lock is released");
    });
  }
}

function lockTimeout() {
  test("lock: a write gives up after 10 seconds, writes nothing and leaves the holder's lock", () => {
    const w = seeded();
    const s = w.open();
    const lock = w.at("store.lock");
    const holder = F.holdLock(w);
    const before = w.bytes();
    const write = () => s.ingestOne(7, "rev-1", { missed: "screened" }, F.SEMANTIC);
    const { out, waited } = F.onFakeClock(write);
    F.refused(out, "lock-timeout", "the write");
    assert.ok(waited >= 10000 && waited < 12000, `waited ${waited} ms on the fake clock`);
    assert.deepStrictEqual(w.bytes(), before, "nothing is written");
    assert.strictEqual(fs.readFileSync(lock, "utf8"), holder, "the lock is still the holder's");
    fs.rmSync(lock);
    F.accepted(write(), "the same write once the lock is free (control)");
    assert.strictEqual(F.issueRow(w.open(), 7).missed.count, 2);
  });
}

async function until(done, name) {
  for (let i = 0; i < 1000; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`${name}: not reached in time`);
}

function concurrency() {
  test("concurrency: writers in 4 processes lose no update, on their own issues and on a shared one", async () => {
    F.store();
    const CHILDREN = 4;
    const OWN = 6;
    const TIMES = 5;
    const SHARED = 500;
    const own = (c) => Array.from({ length: OWN }, (_, i) => c * 10 + i + 11);
    const all = [...Array(CHILDREN).keys()].flatMap(own);
    const w = F.world({
      issues: Object.fromEntries([...all, SHARED].map((n) => [n, F.row()])), surveys: { "sv-1": F.survey([...all, SHARED]) },
    });
    const go = path.join(w.storeDir, "go");
    const runs = [...Array(CHILDREN).keys()].map((c) => {
      const ready = path.join(w.storeDir, `ready-${c}`);
      const specFile = path.join(w.storeDir, `spec-${c}.json`);
      const writes = own(c).map((n) => ({ number: n, result: n % 2 ? { candidate: F.candidate(n, { survey_id: "sv-1" }) } : { missed: "screened" } }));
      fs.writeFileSync(specFile, JSON.stringify({
        mode: "write", source: path.join(F.ROOT, F.SOURCE), storeDir: w.storeDir, repo: F.REPO, session: F.SID, now: F.NOW,
        ready, go, writes, shared: SHARED, sharedTimes: TIMES, meta: F.SEMANTIC,
      }));
      const child = spawn(process.execPath, [CHILD, specFile], { stdio: ["ignore", "pipe", "pipe"], timeout: 40000 });
      let text = "";
      child.stdout.on("data", (d) => { text += d; });
      child.stderr.on("data", (d) => { text += d; });
      return { ready, end: new Promise((r) => { child.on("close", (status) => r({ status, text })); }) };
    });
    await until(() => runs.every((r) => fs.existsSync(r.ready)), "every writer is ready");
    fs.writeFileSync(go, "");
    for (const { status, text } of await Promise.all(runs.map((r) => r.end))) {
      assert.strictEqual(status, 0, `a writer failed: ${text}`);
      assert.deepStrictEqual(JSON.parse(text).failures, [], "no write was refused");
    }
    const s = w.open();
    for (const n of all) {
      if (n % 2) {
        assert.strictEqual(s.candidate(n).state, "pending", `#${n}: candidate`);
        assert.strictEqual(F.lastDeepAt(F.issueRow(s, n)), F.iso(F.START), `#${n}: date`);
      } else assert.strictEqual(F.issueRow(s, n).missed.count, 2, `#${n}: count`);
      assert.notStrictEqual(s.revision(n), "rev-1", `#${n}: revision`);
    }
    assert.strictEqual(F.issueRow(s, SHARED).missed.count, 1 + CHILDREN * TIMES, "the shared count holds every write");
    assert.deepStrictEqual(tmps(w), [], "no temp file is left");
  });
}

function repos() {
  const save = (storeDir, repo) => {
    const s = F.store().openStore({ storeDir, repo, session: F.SID }, F.io(F.NOW));
    F.accepted(s.ingestOne(7, null, { candidate: F.tier1(7, { title: repo }) }, F.TIER1), repo);
  };
  const title = (storeDir, repo) => {
    const c = F.store().openStore({ storeDir, repo, session: F.SID }, F.io(F.NOW)).candidate(7);
    return c && c.title;
  };

  test("repo: each repo has its own directory, and letter case does not make another repo", () => {
    const base = path.join(F.TMP, "repos");
    save(base, "Owner/Name");
    assert.strictEqual(title(base, "owner/other"), null, "a second repo starts empty");
    save(base, "owner/other");
    assert.deepStrictEqual([title(base, "owner/name"), title(base, "owner/other")], ["Owner/Name", "owner/other"]);
    assert.ok(fs.readdirSync(base).includes("owner__name"), `the directory is lower case: ${fs.readdirSync(base)}`);
    assert.ok(fs.existsSync(path.join(base, "owner__other", "candidates", "7.json")));
  });

  test("repo: without storeDir the store lives under the state root", () => {
    F.store();
    const { getStateRoot } = require(path.join(F.ROOT, "hooks/workflow-state/state-io/state-root.js"));
    const root = getStateRoot();
    assert.ok(path.resolve(root).startsWith(path.resolve(process.env.WORKFLOW_STATE_DIR)), "the state root is the pinned one");
    save(undefined, F.REPO);
    assert.ok(fs.existsSync(path.join(root, "sweep-issues", "owner__name", "candidates", "7.json")));
  });
}

module.exports = { broken, repair, killed, lockTimeout, concurrency, repos };

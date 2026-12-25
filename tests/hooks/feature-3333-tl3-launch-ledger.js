"use strict";
// Tests: hooks/lib/tl3-launch-ledger.js
// Tags: TL2, hooks, launch-ledger, jsonl, rotation, concurrency, node-test, scope:issue-specific
// The launch ledger of the TL3 helpers: one JSON line per launch, appended under a lock with rotation,
// and read back over every rotated file. The path comes from TL3_LAUNCH_LEDGER or the real home.
// TL3 gap (what this test does NOT catch): a real `claude -p` launch leaving its row in the ledger.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tl3-launch-ledger-")));
const LEDGER_JS = path.resolve(__dirname, "..", "..", "hooks", "lib", "tl3-launch-ledger.js");
const TEST_PATH = "tests/hooks/TL3-example.sh";
const MIB = 1048576;

after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// Loaded per test: a missing module fails each test on its own.
const ledger = () => require(LEDGER_JS);
const newDir = () => fs.mkdtempSync(path.join(TMP, "case-"));
const envFor = (file) => ({ TL3_LAUNCH_LEDGER: file });
const row = (at, sessionId = randomUUID()) => ({ at, session_id: sessionId, test: TEST_PATH });
const writeRows = (file, rows) => fs.writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
const linesOf = (file) => fs.readFileSync(file, "utf8").trimEnd().split("\n");

caseBegin("the-path-is-the-setting-or-the-real-home-default", "hooks/lib/tl3-launch-ledger.js");
test("resolveLedgerPath", () => {
  const real = path.join(os.userInfo().homedir, ".agents", "tl3-launch-ledger", "launches.jsonl");
  const set = path.join(TMP, "elsewhere", "x.jsonl");
  const cases = [
    { name: "TL3_LAUNCH_LEDGER is used", env: { TL3_LAUNCH_LEDGER: set }, want: set },
    { name: "an empty setting gives the default", env: { TL3_LAUNCH_LEDGER: "" }, want: real },
    { name: "no setting gives the default", env: {}, want: real },
    { name: "a redirected home does not move the default", env: { HOME: TMP, USERPROFILE: TMP }, want: real },
  ];
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const { resolveLedgerPath } = ledger();
  Object.assign(process.env, { HOME: TMP, USERPROFILE: TMP });
  try {
    for (const { name, env, want } of cases) {
      assert.strictEqual(path.resolve(resolveLedgerPath(env)), path.resolve(want), name);
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
test("an MSYS path in TL3_LAUNCH_LEDGER lands in the same file as its Windows form", { skip: process.platform !== "win32" }, () => {
  const file = path.join(newDir(), "launches.jsonl");
  const msys = file.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  assert.strictEqual(ledger().appendLaunch({ sessionId: randomUUID(), test: TEST_PATH }, envFor(msys)).ok, true);
  assert.strictEqual(linesOf(file).length, 1);
});
caseEnd();

caseBegin("a-launch-is-one-line-of-time-session-and-test", "hooks/lib/tl3-launch-ledger.js");
test("appendLaunch creates the directory and writes exactly the three fields", () => {
  const file = path.join(newDir(), "new", "dir", "launches.jsonl");
  const at = "2026-01-02T03:04:05.678Z";
  const sessionId = randomUUID();
  const r = ledger().appendLaunch({ sessionId, test: TEST_PATH, at }, envFor(file));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(path.resolve(r.path), path.resolve(file));
  assert.deepStrictEqual(linesOf(file).map((l) => JSON.parse(l)), [{ at, session_id: sessionId, test: TEST_PATH }]);
});
test("without at the current time is written as ISO", () => {
  const file = path.join(newDir(), "launches.jsonl");
  const before = Date.now();
  ledger().appendLaunch({ sessionId: randomUUID(), test: TEST_PATH }, envFor(file));
  const { at } = JSON.parse(linesOf(file)[0]);
  assert.strictEqual(new Date(at).toISOString(), at);
  assert.ok(Date.parse(at) >= before && Date.parse(at) <= Date.now(), at);
});
test("two launches of one session are two rows", () => {
  const env = envFor(path.join(newDir(), "launches.jsonl"));
  const sessionId = randomUUID();
  for (let i = 0; i < 2; i++) ledger().appendLaunch({ sessionId, test: TEST_PATH }, env);
  assert.deepStrictEqual(ledger().readLaunches(env).rows.map((r) => r.session_id), [sessionId, sessionId]);
});
caseEnd();

caseBegin("parallel-appends-lose-no-row", "hooks/lib/tl3-launch-ledger.js");
test("8 processes appending 20 rows each leave 160 whole rows", async () => {
  const file = path.join(newDir(), "launches.jsonl");
  const src = `const l = require(${JSON.stringify(LEDGER_JS)});
    for (let i = 0; i < 20; i++) {
      const r = l.appendLaunch({ sessionId: process.argv[1] + "-" + i, test: "t.sh" });
      if (!r.ok) { console.error(r.error); process.exit(1); }
    }`;
  const want = [];
  const runs = Array.from({ length: 8 }, (_, p) => {
    for (let i = 0; i < 20; i++) want.push(`p${p}-${i}`);
    const child = spawn(process.execPath, ["-e", src, `p${p}`], { env: { ...process.env, ...envFor(file) }, stdio: ["ignore", "ignore", "pipe"], timeout: 45000 });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    return new Promise((resolve) => { child.on("close", (code) => resolve({ code, err })); });
  });
  for (const { code, err } of await Promise.all(runs)) assert.strictEqual(code, 0, err);
  assert.deepStrictEqual(linesOf(file).map((l) => JSON.parse(l).session_id).sort(), want.sort());
});
caseEnd();

caseBegin("reading-covers-every-rotated-file", "hooks/lib/tl3-launch-ledger.js");
test("an append that rotates a full file keeps its rows readable and oldestAt unchanged", () => {
  const file = path.join(newDir(), "launches.jsonl");
  const oldest = "2026-01-01T00:00:00.000Z";
  const rows = [row(oldest)];
  const size = Buffer.byteLength(`${JSON.stringify(rows[0])}\n`);
  while (rows.length * size < MIB) rows.push(row("2026-02-01T00:00:00.000Z"));
  writeRows(file, rows);
  const env = envFor(file);
  assert.strictEqual(ledger().appendLaunch({ sessionId: randomUUID(), test: TEST_PATH }, env).ok, true);
  assert.strictEqual(linesOf(file).length, 1, "the append rotated the full file");
  const r = ledger().readLaunches(env);
  assert.deepStrictEqual([r.ok, r.rows.length, r.oldestAt], [true, rows.length + 1, oldest]);
});
test("oldestAt is the earliest time of all four files, wherever that row stands", () => {
  const file = path.join(newDir(), "launches.jsonl");
  const oldest = "2026-01-01T00:00:00.000Z";
  const files = {
    "": [row("2026-01-09T00:00:00.000Z")],
    ".1": [row("2026-01-07T00:00:00.000Z")],
    ".2": [row("2026-01-05T00:00:00.000Z")],
    ".3": [row("2026-01-03T00:00:00.000Z"), row(oldest), row("2026-01-04T00:00:00.000Z")],
  };
  for (const [suffix, rows] of Object.entries(files)) writeRows(file + suffix, rows);
  const r = ledger().readLaunches(envFor(file));
  assert.deepStrictEqual([r.ok, r.oldestAt], [true, oldest]);
  assert.deepStrictEqual(r.rows.map((x) => x.session_id).sort(), Object.values(files).flat().map((x) => x.session_id).sort());
});
caseEnd();

caseBegin("an-unwritable-place-is-reported-not-thrown", "hooks/lib/tl3-launch-ledger.js");
test("appendLaunch returns ok false with the path and an error", () => {
  const dir = newDir();
  fs.writeFileSync(path.join(dir, "blocker"), "a regular file\n");
  fs.mkdirSync(path.join(dir, "a-directory"));
  const cases = [
    { name: "the parent is a regular file", file: path.join(dir, "blocker", "launches.jsonl") },
    { name: "the ledger path is a directory", file: path.join(dir, "a-directory") },
  ];
  for (const { name, file } of cases) {
    const r = ledger().appendLaunch({ sessionId: randomUUID(), test: TEST_PATH }, envFor(file));
    assert.strictEqual(r.ok, false, name);
    assert.strictEqual(path.resolve(r.path), path.resolve(file), name);
    assert.ok(r.error, `${name}: error is empty`);
  }
});
caseEnd();

caseBegin("broken-lines-do-not-hide-the-other-rows", "hooks/lib/tl3-launch-ledger.js");
test("readLaunches returns the whole rows around a cut line, a non-object and a blank line", () => {
  const file = path.join(newDir(), "launches.jsonl");
  const [a, b] = [row("2026-01-02T00:00:00.000Z"), row("2026-01-03T00:00:00.000Z")];
  fs.writeFileSync(file, `${JSON.stringify(a)}\n{"at":"2025-01-01T00:00\nnull\n\n${JSON.stringify(b)}\n`);
  const r = ledger().readLaunches(envFor(file));
  assert.deepStrictEqual([r.ok, r.rows, r.oldestAt], [true, [a, b], a.at]);
});
caseEnd();

caseBegin("a-missing-ledger-differs-from-an-empty-one", "hooks/lib/tl3-launch-ledger.js");
test("no file gives ok false; an empty file gives ok true; both have no oldestAt", () => {
  const dir = newDir();
  const missing = ledger().readLaunches(envFor(path.join(dir, "missing.jsonl")));
  assert.deepStrictEqual([missing.ok, missing.rows, missing.oldestAt], [false, [], null]);
  assert.deepStrictEqual(fs.readdirSync(dir), [], "reading creates nothing");
  fs.writeFileSync(path.join(dir, "empty.jsonl"), "");
  const empty = ledger().readLaunches(envFor(path.join(dir, "empty.jsonl")));
  assert.deepStrictEqual([empty.ok, empty.rows, empty.oldestAt], [true, [], null]);
});
caseEnd();

"use strict";
// Tests: hooks/lib/claude-sessions.js
// Tags: TL1, TL2, scope:issue-specific, qcd-kpi, issue-3228, session-census, sessions-entry, fail-open
// #3228 detail decision 3: readSessionsEntries(fields, {deadline, now}) reads <claudeConfigDir()>/sessions/*.json and
// returns entries holding only the asked fields, "unavailable", or "deadline-exceeded"; isPidAlive(pid) is signal 0.
// Table-driven: each row of a table is one named case, and every assert message starts with that name.
// TL3 gap: the real Claude Code sessions dir format is not public; a format change is caught only on a live host.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-session-reader-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });
const M = P.load("hooks/lib/claude-sessions.js");
const J = JSON.stringify;
let nDir = 0;

// configWith(files) -> a fresh Claude config dir whose sessions/ holds files {relPath: text}; null -> no sessions dir.
function configWith(files) {
  const dir = path.join(TMP, `cfg-${++nDir}`);
  fs.mkdirSync(dir, { recursive: true });
  if (files === null) return dir;
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(dir, "sessions", rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  return dir;
}
// withConfig(dir, fn, reads) -> {value, reads}: fn() while CLAUDE_CONFIG_DIR is dir; reads (a fresh array unless the
// caller passes one it watches during the call) collects every path fs was asked to open.
function withConfig(dir, fn, reads = []) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  const spied = ["readFileSync", "openSync", "createReadStream"].map((k) => [k, fs[k]]);
  for (const [k, real] of spied) fs[k] = function spy(p, ...rest) { if (typeof p === "string" || p instanceof URL || Buffer.isBuffer(p)) reads.push(String(p)); return real.call(this, p, ...rest); };
  process.env.CLAUDE_CONFIG_DIR = dir;
  try { return { value: fn(), reads }; } finally { for (const [k, real] of spied) fs[k] = real; if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved; }
}
// failingDir(fn) -> fn() while every listing of a sessions dir (readdirSync / opendirSync) throws EACCES.
function failingDir(fn) {
  const spied = ["readdirSync", "opendirSync"].map((k) => [k, fs[k]]);
  for (const [k, real] of spied) {
    fs[k] = function spy(p, ...rest) {
      if (/[\\/]sessions[\\/]?$/.test(String(p))) throw Object.assign(new Error(`EACCES: permission denied, scandir '${p}'`), { code: "EACCES" });
      return real.call(this, p, ...rest);
    };
  }
  try { return fn(); } finally { for (const [k, real] of spied) fs[k] = real; }
}
// killThrowing(code, fn) -> {value, calls}: fn() while process.kill throws an error with that code (null -> returns true).
function killThrowing(code, fn) {
  const real = process.kill;
  const calls = [];
  process.kill = (pid, sig) => {
    calls.push([pid, sig]);
    if (code === null) return true;
    throw Object.assign(new Error(`kill ${code}`), { code });
  };
  try { return { value: fn(), calls }; } finally { process.kill = real; }
}
const A = P.uuid(0x32281001);
const B = P.uuid(0x32281002);
const C = P.uuid(0x32281003);
const sessionReads = (reads) => reads.filter((p) => /[\\/]sessions[\\/]/.test(p));
const byId = (v) => (Array.isArray(v) ? v.slice().sort((x, y) => String(x.sessionId).localeCompare(String(y.sessionId))) : v);
const read = (dir, fields, opts) => withConfig(dir, () => M.readSessionsEntries(fields, opts)).value;

// T-R0: the module surface.
const EXPORTS = [
  ["T-R0 readSessionsEntries is a function", () => typeof M.readSessionsEntries, "function"],
  ["T-R0 isPidAlive is a function", () => typeof M.isPidAlive, "function"],
  ["T-R0 UNAVAILABLE is \"unavailable\"", () => M.UNAVAILABLE, "unavailable"],
  ["T-R0 DEADLINE_EXCEEDED is a string", () => typeof M.DEADLINE_EXCEEDED, "string"],
  ["T-R0 DEADLINE_EXCEEDED differs from UNAVAILABLE", () => M.DEADLINE_EXCEEDED !== M.UNAVAILABLE, true],
];
for (const [name, actual, expected] of EXPORTS) {
  test(name, () => assert.strictEqual(actual(), expected, `${name}: got ${J(actual())}`));
}

// T-R1 / T-R2 / T-R7: {name, files (null = no sessions dir), fields, expected (array -> compared by id, else the
// sentinel), wrap (optional fn(read) that changes the fs around the read)}.
const ENTRIES = [
  { name: "T-R1 fields narrow each entry (sessionId, name, updatedAt)",
    files: { "a.json": J({ sessionId: A, name: "A", updatedAt: 100, pid: 4242, extra: true }), "b.json": J({ sessionId: B, name: "B", updatedAt: 200 }) },
    fields: ["sessionId", "name", "updatedAt"], expected: [{ sessionId: A, name: "A", updatedAt: 100 }, { sessionId: B, name: "B", updatedAt: 200 }] },
  { name: "T-R1 the entry lacking an asked field (pid) is dropped",
    files: { "a.json": J({ sessionId: A, name: "A", updatedAt: 100, pid: 4242, extra: true }), "b.json": J({ sessionId: B, name: "B", updatedAt: 200 }) },
    fields: ["sessionId", "pid"], expected: [{ sessionId: A, pid: 4242 }] },
  { name: "T-R1 empty sessionId, pid 0 / 1.5 / \"7\" and an unparsable file are dropped",
    files: { "ok.json": J({ sessionId: A, pid: 7 }), "e1.json": J({ sessionId: "", pid: 7 }), "e2.json": J({ sessionId: B, pid: 0 }), "e3.json": J({ sessionId: C, pid: 1.5 }), "e4.json": J({ sessionId: C, pid: "7" }), "e5.json": "{not json" },
    fields: ["sessionId", "pid"], expected: [{ sessionId: A, pid: 7 }] },
  { name: "T-R1 a non-finite updatedAt drops the only entry -> UNAVAILABLE",
    files: { "t.json": J({ sessionId: A, name: "A", updatedAt: "100" }) }, fields: ["sessionId", "updatedAt"], expected: "unavailable" },
  { name: "T-R2 no sessions dir -> UNAVAILABLE", files: null, fields: ["sessionId", "pid"], expected: "unavailable" },
  { name: "T-R2 a dir of only invalid entries -> UNAVAILABLE",
    files: { "x.json": J({ sessionId: A }), "y.json": "[]" }, fields: ["sessionId", "pid"], expected: "unavailable" },
  { name: "T-R7 a sessions dir that cannot be listed (EACCES) -> UNAVAILABLE, not a throw",
    files: { "a.json": J({ sessionId: A, pid: 11 }) }, fields: ["sessionId", "pid"], expected: "unavailable", wrap: failingDir },
  { name: "T-R7 counterpart: the same dir, listable -> the entry",
    files: { "a.json": J({ sessionId: A, pid: 11 }) }, fields: ["sessionId", "pid"], expected: [{ sessionId: A, pid: 11 }] },
  // #3380: opts emptyOk tells "no session" from "cannot tell"; startedAt and kind are readable.
  { name: "T-R8 emptyOk: a readable dir with no valid entry -> []",
    files: { "x.json": J({ sessionId: A }) }, fields: ["sessionId", "pid"], opts: { emptyOk: true }, expected: [] },
  { name: "T-R8 emptyOk: a readable dir with no .json file -> []",
    files: { "x.key": "k" }, fields: ["sessionId", "pid"], opts: { emptyOk: true }, expected: [] },
  { name: "T-R8 emptyOk: no sessions dir -> UNAVAILABLE", files: null, fields: ["sessionId", "pid"], opts: { emptyOk: true }, expected: "unavailable" },
  { name: "T-R8 emptyOk: a dir that cannot be listed -> UNAVAILABLE",
    files: { "a.json": J({ sessionId: A, pid: 11 }) }, fields: ["sessionId", "pid"], opts: { emptyOk: true }, expected: "unavailable", wrap: failingDir },
  { name: "T-R8 emptyOk with strict: an invalid entry -> UNAVAILABLE, not []",
    files: { "x.json": "{not json" }, fields: ["sessionId", "pid"], opts: { emptyOk: true, strict: true }, expected: "unavailable" },
  { name: "T-R9 startedAt and kind are returned; an entry whose types are wrong is dropped",
    files: { "a.json": J({ sessionId: A, startedAt: 100, kind: "bg" }), "b.json": J({ sessionId: B, startedAt: "100", kind: "bg" }), "c.json": J({ sessionId: C, startedAt: 100, kind: 5 }) },
    fields: ["sessionId", "startedAt", "kind"], expected: [{ sessionId: A, startedAt: 100, kind: "bg" }] },
];
for (const { name, files, fields, opts, expected, wrap } of ENTRIES) {
  test(name, () => {
    const dir = configWith(files);
    const value = (wrap || ((f) => f()))(() => read(dir, fields, opts));
    if (Array.isArray(expected)) assert.deepStrictEqual(byId(value), expected, `${name}: got ${J(value)}`);
    else assert.strictEqual(value, expected, `${name}: got ${J(value)}`);
  });
}

test("T-R3 only regular .json files directly under sessions/ are opened", () => {
  const name = "T-R3";
  const dir = configWith({ "a.json": J({ sessionId: A, pid: 11 }), "x.key": J({ sessionId: B, pid: 12 }), "sub/c.json": J({ sessionId: C, pid: 13 }) });
  const { value, reads } = withConfig(dir, () => M.readSessionsEntries(["sessionId", "pid"]));
  assert.deepStrictEqual(value, [{ sessionId: A, pid: 11 }], `${name}: entries ${J(value)}`);
  const opened = sessionReads(reads);
  assert.ok(opened.length >= 1, `${name}: nothing opened: ${J(reads)}`);
  assert.ok(opened.every((p) => /[\\/]sessions[\\/]a\.json$/.test(p)), `${name}: opened more than a.json: ${J(opened)}`);
});

test("T-R4 a field name outside the table throws", () => {
  const dir = configWith({ "a.json": J({ sessionId: A, pid: 11 }) });
  assert.throws(() => read(dir, ["sessionId", "cwd"]), (e) => e instanceof Error && !/cannot load/.test(e.message), "T-R4: no throw for the field cwd");
});

test("T-R6 the deadline passing after the first file was read gives DEADLINE_EXCEEDED, not the partial list; no deadline reads all", () => {
  const name = "T-R6";
  const dir = configWith({ "a.json": J({ sessionId: A, pid: 11 }), "b.json": J({ sessionId: B, pid: 12 }), "c.json": J({ sessionId: C, pid: 13 }) });
  // The clock reads 0 until a sessions file has been opened and 100 after: the deadline 50 passes mid-scan, with one
  // valid entry already read.
  const reads = [];
  const now = () => (sessionReads(reads).length >= 1 ? 100 : 0);
  const { value } = withConfig(dir, () => M.readSessionsEntries(["sessionId", "pid"], { deadline: 50, now }), reads);
  assert.ok(sessionReads(reads).length >= 1, `${name}: no entry was read before the deadline passed (the case did not reach mid-scan)`);
  assert.strictEqual(sessionReads(reads).length, 1, `${name}: kept opening files after the deadline: ${J(sessionReads(reads))}`);
  assert.ok(!Array.isArray(value), `${name}: the partial result came back: ${J(value)}`);
  assert.strictEqual(value, M.DEADLINE_EXCEEDED, `${name}: got ${J(value)}`);
  const all = read(dir, ["sessionId", "pid"]);
  assert.deepStrictEqual(byId(all), [{ sessionId: A, pid: 11 }, { sessionId: B, pid: 12 }, { sessionId: C, pid: 13 }], `${name}: no deadline reads all`);
});

test("T-R5 isPidAlive: own pid true, a child that has exited false", () => {
  const name = "T-R5";
  assert.strictEqual(M.isPidAlive(process.pid), true, `${name}: own pid`);
  const r = cp.spawnSync(process.execPath, ["-e", ""], { timeout: 30000 });
  assert.ok(Number.isInteger(r.pid) && r.pid > 0, `${name}: no child pid: ${r.pid}`);
  assert.strictEqual(M.isPidAlive(r.pid), false, `${name}: exited child ${r.pid}`);
});

// T-R7 isPidAlive under a stubbed process.kill: [name, error code (null -> kill returns true), expected].
const KILLS = [
  ["T-R7 isPidAlive: EPERM (alive, not ours) -> true", "EPERM", true],
  ["T-R7 isPidAlive: an unknown error code -> true", "EWHATEVER", true],
  ["T-R7 isPidAlive: ESRCH -> false", "ESRCH", false],
  ["T-R7 isPidAlive: kill succeeds -> true", null, true],
];
for (const [name, code, expected] of KILLS) {
  test(name, () => {
    const { value, calls } = killThrowing(code, () => M.isPidAlive(4242));
    assert.strictEqual(value, expected, `${name}: got ${value}`);
    assert.deepStrictEqual(calls, [[4242, 0]], `${name}: isPidAlive must probe with signal 0 only: ${J(calls)}`);
  });
}

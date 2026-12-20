"use strict";
// tests/hooks/feature-3056-pm-level-cost.js
// Tests: hooks/user-prompt-submit-issue-title/level.js, hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/record.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, session-name, perf, issue-3056, issue-3283
// #3056 T10: the per-prompt level lookup costs no PM-state scan for a PM without a pml2 record or an archived one,
// scans once for a PML2 and then reuses rec.level while its key (pml2, archived_at, successor_session_id) holds, and
// fails open to pml1. Assumed contract: levelFor(sid, state, rec, now) -> "pml1" | "pml2", caching in rec.level =
// {sid, key, level}. A scan is counted as one fs.readdirSync of a state root (scan.js listPmFilesReportRaw).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-cost-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { W, P, rec, seed, world, promote, ok, patchPm } = F;
const L = () => P.load("hooks/user-prompt-submit-issue-title/level.js");
const roots = () => require(path.join(P.ROOT, "hooks", "workflow-state", "state-io", "state-root")).listStateRoots().map((r) => path.resolve(r));

// counted(body) -> {value, scans}: body's result and how many times it listed a state root.
function counted(body) {
  const watched = new Set(roots());
  const saved = fs.readdirSync;
  let scans = 0;
  fs.readdirSync = function (p, ...rest) {
    try { if (watched.has(path.resolve(String(p)))) scans++; } catch (_) { /* not a path */ }
    return saved.call(fs, p, ...rest);
  };
  try { return { value: body(), scans }; } finally { fs.readdirSync = saved; }
}
const levelOf = (sid, r) => L().levelFor(sid, P.raw(sid), r, Date.now());
const emptyRec = () => ({ v: 1, last_emitted: null, titles: {}, failures: {} });

caseBegin("pm-level-cost-no-scan", "hooks/user-prompt-submit-issue-title/level.js");
test("T10a a PM without a pml2 record is pml1 with no state scan", () => world(() => {
  const a = seed("PM-a");
  const x = counted(() => levelOf(a.sid, emptyRec()));
  assert.strictEqual(x.value, "pml1");
  assert.strictEqual(x.scans, 0);
}));
test("T10b an archived PM is pml1 with no state scan, even with a pml2 key", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  patchPm(a.sid, { archived_at: "2026-11-25T00:00:00.000Z" });
  const x = counted(() => levelOf(a.sid, emptyRec()));
  assert.strictEqual(x.value, "pml1");
  assert.strictEqual(x.scans, 0);
}));
caseEnd();

caseBegin("pm-level-cost-cache", "hooks/user-prompt-submit-issue-title/level.js");
test("T10c a PML2 scans once, records rec.level, and the next prompt reuses it without a scan", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const r = emptyRec();
  const first = counted(() => levelOf(a.sid, r));
  assert.strictEqual(first.value, "pml2");
  assert.ok(first.scans >= 1, `first lookup scanned ${first.scans} times`);
  assert.ok(r.level && r.level.sid === a.sid && r.level.level === "pml2" && r.level.key !== undefined, JSON.stringify(r.level));
  const second = counted(() => levelOf(a.sid, r));
  assert.strictEqual(second.value, "pml2");
  assert.strictEqual(second.scans, 0);
}));
test("T10d a changed pml2 record invalidates the cache: the removed side rescans and reads pml1", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const c = seed("PM-c");
  const r = emptyRec();
  assert.strictEqual(levelOf(a.sid, r), "pml2");
  ok(promote(c.sid, "--repo x"));
  const x = counted(() => levelOf(a.sid, r));
  assert.strictEqual(x.value, "pml1");
  assert.ok(x.scans >= 1, `the stale cache was reused (${x.scans} scans)`);
}));
test("T10e a cache entry of another session is not reused", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const r = emptyRec();
  assert.strictEqual(levelOf(a.sid, r), "pml2");
  r.level = Object.assign({}, r.level, { sid: W.nextSid(), level: "pml1" });
  assert.strictEqual(levelOf(a.sid, r), "pml2");
}));
caseEnd();

// The cache must outlive one prompt: title.run reads and writes the chain record each prompt (record.js), so
// rec.level only saves a scan if it survives that round trip.
const TITLE = () => P.load("hooks/user-prompt-submit-issue-title/title.js");
const RECORD = () => P.load("hooks/user-prompt-submit-issue-title/record.js");
const TRANSCRIPT = path.join(neutral, "transcript.jsonl");
fs.writeFileSync(TRANSCRIPT, "");
// rootPm(name, pml2) -> a seeded PM that is a confirmed root (record.js recordSid: a SessionStart transcript, no ancestry).
function rootPm(name, pml2) {
  const s = seed(name, pml2);
  const st = P.raw(s.sid);
  st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: TRANSCRIPT });
  P.writeRaw(s.sid, st);
  return s;
}
const prompt = (sid) => TITLE().run({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt: "next", cwd: W.home, __origin: "https://github.com/o/r.git" },
  { fetchTitle: () => "Fixture title", now: () => Date.now() });

caseBegin("pm-level-cost-persist", "hooks/user-prompt-submit-issue-title/record.js");
test("T10g the level cache persists across prompts: the second title.run scans no PM state", () => world(() => {
  const a = rootPm("PM-a", rec({ "o/x": 1 }));
  const first = counted(() => prompt(a.sid));
  assert.ok(first.scans >= 1, `the first prompt never looked the level up (${first.scans} scans)`);
  const kept = RECORD().readRecord(a.sid).level;
  assert.ok(kept && kept.sid === a.sid && kept.level === "pml2", `rec.level after the first prompt: ${JSON.stringify(kept)}`);
  const second = counted(() => prompt(a.sid));
  assert.strictEqual(second.scans, 0);
}));
test("T10h writeRecord then readRecord keeps level {sid, key, level}", () => world(() => {
  const a = rootPm("PM-a");
  const level = { sid: a.sid, key: "fixture-key", level: "pml2" };
  assert.strictEqual(RECORD().writeRecord(a.sid, Object.assign(emptyRec(), { level })), true);
  assert.deepStrictEqual(RECORD().readRecord(a.sid).level, level);
}));
caseEnd();

caseBegin("pm-level-cost-fail-open","hooks/user-prompt-submit-issue-title/level.js");
test("T10f a scan that throws fails open to pml1 and does not throw", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const scan = require(path.join(P.ROOT, "hooks", "pm-session", "scan"));
  const saved = { raw: scan.listPmFilesRaw, rep: scan.listPmFilesReportRaw };
  const boom = () => { throw new Error("injected scan failure"); };
  const savedReaddir = fs.readdirSync;
  const watched = new Set(roots());
  scan.listPmFilesRaw = boom;
  scan.listPmFilesReportRaw = boom;
  fs.readdirSync = function (p, ...rest) {
    if (watched.has(path.resolve(String(p)))) boom();
    return savedReaddir.call(fs, p, ...rest);
  };
  let v;
  try { v = levelOf(a.sid, emptyRec()); } finally {
    scan.listPmFilesRaw = saved.raw;
    scan.listPmFilesReportRaw = saved.rep;
    fs.readdirSync = savedReaddir;
  }
  assert.strictEqual(v, "pml1");
}));
caseEnd();

// #3283 S2: the per-session own record beside the chain record (cases in ./feature-3056-pm-level-cost/).
const OR = require(path.join(__dirname, "feature-3056-pm-level-cost", "own-record-cases.js"));
const orCtx = { W, P, seed, world, patchPm, neutral };

caseBegin("own-record-judge-without-record", "hooks/user-prompt-submit-issue-title/title.js");
OR.judgeWithoutRecord(orCtx);
caseEnd();

caseBegin("own-record-copied-name", "hooks/user-prompt-submit-issue-title/title.js");
OR.copiedName(orCtx);
caseEnd();

caseBegin("own-record-io", "hooks/user-prompt-submit-issue-title/record.js");
OR.ownRecordIo(orCtx);
caseEnd();

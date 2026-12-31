"use strict";
// Tests: bin/lib/qcd-kpi/reserve.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, session-reservations, reserve-fixer, release-fixer
// #3228 decision 1: reserveFixer({ref, now?}, io) / releaseFixer({ref}, io) / parseIssue(text), called in-process.
// The CLI-level grant / refusal / lock cases live in feature-3228-reserve-fixer.js; this file covers what the child
// process run cannot reach: parseIssue's edges, release with no file or an invalid file, the exact refusal output, and
// exit 3 (a write failure) through a reservations path that is a regular file.
// HOME / USERPROFILE / CLAUDE_CONFIG_DIR / AGENTS_MAIN_ROOT / CLAUDE_PROJECT_DIR point at tmp before the first call.
// TL3 gap: a real PML2 session calling bin/qcd-kpi on a host with live Claude Code sessions.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-reserve-direct-"));
const HOME = path.join(TMP, "home");
const ENV_ROOT = path.join(TMP, "env-root");
const PROJECT = path.join(TMP, "project");
const CFG = path.join(TMP, "cfg");
const TRANSCRIPTS = path.join(TMP, "transcripts");
for (const d of [HOME, ENV_ROOT, PROJECT, path.join(CFG, "sessions"), TRANSCRIPTS]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(ENV_ROOT, ".env"), "MAX_SESSIONS_PER_HOST=7\n");
const PINS = {
  HOME, USERPROFILE: HOME, CLAUDE_CONFIG_DIR: CFG, AGENTS_MAIN_ROOT: ENV_ROOT, CLAUDE_PROJECT_DIR: PROJECT,
  CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS, AGENTS_STATE_DIR: path.join(TMP, "agents-state"),
};
const SAVED = [...Object.keys(PINS), "MAX_SESSIONS_PER_HOST"].map((k) => [k, process.env[k]]);
Object.assign(process.env, PINS);
delete process.env.MAX_SESSIONS_PER_HOST;
const DOT_AGENTS = path.join(HOME, ".agents");
const RES_DIR = path.join(DOT_AGENTS, "session-reservations");
const RES_FILE = path.join(RES_DIR, "reservations.json");
after(() => {
  for (const [k, v] of SAVED) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  delete process.env.CLAUDE_CODE_SESSION_ID;
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});
beforeEach(() => {
  fs.rmSync(DOT_AGENTS, { recursive: true, force: true });
  delete process.env.CLAUDE_CODE_SESSION_ID;
});

const R = P.load("bin/lib/qcd-kpi/reserve.js");
let nSid = 0;
// capture() -> an io that records each out / err line, plus the lists.
function capture() {
  const out = [];
  const err = [];
  return { io: { out: (s) => out.push(String(s)), err: (s) => err.push(String(s)) }, out, err };
}
// asPm() -> seeds an active PM, lists it as the one live session and makes it the caller.
function asPm() {
  const sid = P.uuid(0x3228d000 + ++nSid);
  P.seedPm(sid, P.pm({ id: `pm-direct${String(nSid).padStart(4, "0")}`, name: "PM-direct" }), { wfInit: "complete" });
  fs.writeFileSync(path.join(CFG, "sessions", "0.json"), JSON.stringify({ sessionId: sid, name: "pm", updatedAt: Date.now(), pid: process.pid }));
  process.env.CLAUDE_CODE_SESSION_ID = sid;
  return sid;
}
const ref = (repo, number) => ({ repo, number });
function seed(text) { fs.mkdirSync(RES_DIR, { recursive: true }); fs.writeFileSync(RES_FILE, text); }

caseBegin("parse-issue", "bin/lib/qcd-kpi/reserve.js");
// [name, input, expected] -> parseIssue(input) deep-equals expected (null = refused).
for (const [name, input, want] of [
  ["a minimal owner/repo#N", "o/fix#1", ref("o/fix", 1)],
  ["dots, dashes and underscores in the repo", "my-org/a_b.c#3228", ref("my-org/a_b.c", 3228)],
  ["an empty string", "", null],
  ["null", null, null],
  ["undefined", undefined, null],
  ["no repo", "#5", null],
  ["no slash", "o#5", null],
  ["no #N", "o/fix", null],
  ["an empty number", "o/fix#", null],
  ["number 0", "o/fix#0", null],
  ["a leading zero", "o/fix#05", null],
  ["a negative number", "o/fix#-1", null],
  ["a trailing letter", "o/fix#1x", null],
  ["a leading space", " o/fix#1", null],
  ["a trailing space", "o/fix#1 ", null],
  ["two slashes", "o/f/x#1", null],
  ["a shell metacharacter", "o/fix#1;rm", null],
]) {
  test(`parseIssue: ${name} -> ${want ? "accepted" : "null"}`, () => {
    assert.deepStrictEqual(R.parseIssue(input), want, `input ${JSON.stringify(input)}`);
  });
}
caseEnd();

caseBegin("reserve-fixer-refusal-output", "bin/lib/qcd-kpi/reserve.js");
test("a caller that is not a PM -> 4, out is exactly REASON=not-pm, nothing on err, no reservations dir", () => {
  const c = capture();
  assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9101) }, c.io), 4);
  assert.deepStrictEqual(c.out, ["REASON=not-pm"]);
  assert.deepStrictEqual(c.err, []);
  assert.ok(!fs.existsSync(RES_DIR), "a refused caller created the reservations dir");
});
test("an invalid reservations file -> 4 REASON=unknown, 0 valid records, and the hint names the requested issue", () => {
  asPm();
  seed("{not json");
  const c = capture();
  assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9102) }, c.io), 4);
  assert.deepStrictEqual(c.out, ["REASON=unknown"]);
  assert.ok(c.err.some((l) => l.includes("valid reservations: 0")), c.err.join("\n"));
  assert.ok(c.err.some((l) => l.endsWith("release-fixer --issue o/fix#9102")), c.err.join("\n"));
  assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), "{not json");
});
caseEnd();

caseBegin("reserve-fixer-write-failure", "bin/lib/qcd-kpi/reserve.js");
test("a reservations path that is a regular file -> 3, a write-failed line on err, nothing on out", () => {
  asPm();
  fs.mkdirSync(DOT_AGENTS, { recursive: true });
  fs.writeFileSync(RES_DIR, "not a dir");
  const c = capture();
  assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9103) }, c.io), 3);
  assert.deepStrictEqual(c.out, []);
  assert.ok(c.err.some((l) => l.startsWith("qcd-kpi: reservations write failed:")), c.err.join("\n"));
  assert.strictEqual(fs.readFileSync(RES_DIR, "utf8"), "not a dir");
});
caseEnd();

caseBegin("release-fixer-edges", "bin/lib/qcd-kpi/reserve.js");
test("release with no reservations file -> 0 RELEASED=0, and no file or dir is created; again the same", () => {
  for (let i = 0; i < 2; i++) {
    const c = capture();
    assert.strictEqual(R.releaseFixer({ ref: ref("o/fix", 9104) }, c.io), 0);
    assert.deepStrictEqual(c.out, ["RELEASED=0"], `run #${i + 1}`);
  }
  assert.ok(!fs.existsSync(RES_DIR), "release created the reservations dir");
});
test("release of a granted reservation -> RELEASED=1 (the count, not a flag)", () => {
  asPm();
  const g = capture();
  assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9105) }, g.io), 0, g.err.join("\n"));
  assert.match(g.out[0], /^RESERVED=\S+ QCD_MAX_FIXER_SESSIONS=5$/);
  const c = capture();
  assert.strictEqual(R.releaseFixer({ ref: ref("O/Fix", 9105) }, c.io), 0);
  assert.deepStrictEqual(c.out, ["RELEASED=1"]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(RES_FILE, "utf8")).reservations, []);
});
test("release on an invalid reservations file -> 4 REASON=unknown, no record list, file untouched", () => {
  seed('{"version":2,"reservations":[]}');
  const c = capture();
  assert.strictEqual(R.releaseFixer({ ref: ref("o/fix", 9106) }, c.io), 4);
  assert.deepStrictEqual(c.out, ["REASON=unknown"]);
  assert.deepStrictEqual(c.err, []);
  assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), '{"version":2,"reservations":[]}');
});
caseEnd();

caseBegin("reserve-fixer-session-spawn", "bin/lib/qcd-kpi/reserve.js");
// #3380: a session launch of the issue that has no session yet.
const launching = (issue) => ({
  id: "1.launch", purpose: "session-spawn", issue: `spawn:${issue}`, holder_session: P.uuid(0x3228dfff), reserved_at: new Date().toISOString(), expires_at: "9999-12-31T23:59:59.999Z", claimed_by: null,
  spawn: { launch_id: "11111111-2222-4333-8444-555555555555", short_id: null, kind: "workflow", weight: 1, issues: [issue], name: null, launch_until: new Date(Date.now() + 120000).toISOString(), claude_dir: CFG, prior: [] },
});
test("reserve-fixer and release-fixer on an issue being launched -> 4 REASON=starting, the record kept", () => {
  asPm();
  const text = JSON.stringify({ version: 1, reservations: [launching("o/fix#9107")] });
  for (const f of ["reserveFixer", "releaseFixer"]) {
    seed(text);
    const c = capture();
    assert.strictEqual(R[f]({ ref: ref("O/Fix", 9107) }, c.io), 4, f);
    assert.deepStrictEqual(c.out, ["REASON=starting"], f);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(RES_FILE, "utf8")), JSON.parse(text), f);
  }
});
test("counterpart: another issue is granted and released next to the launch", () => {
  asPm();
  seed(JSON.stringify({ version: 1, reservations: [launching("o/fix#9107")] }));
  const g = capture();
  assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9108) }, g.io), 0, g.err.join("\n"));
  const c = capture();
  assert.strictEqual(R.releaseFixer({ ref: ref("o/fix", 9108) }, c.io), 0);
  assert.deepStrictEqual(c.out, ["RELEASED=1"]);
});
test("reserve-fixer on an issue a live workflow session has, with no reservation left -> 4 REASON=running", () => {
  const caller = asPm();
  const sid = P.uuid(0x3228de01);
  const st = P.seedState(sid, { wfInit: "complete" });
  P.writeRaw(sid, Object.assign(st, { pm_owner_records: { "o/fix#9109": { pm_id: null, at: new Date().toISOString() } } }));
  const entry = path.join(CFG, "sessions", "1.json");
  fs.writeFileSync(entry, JSON.stringify({ sessionId: sid, name: "wf", updatedAt: Date.now(), pid: process.pid }));
  try {
    const c = capture();
    assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9109) }, c.io), 4, caller);
    assert.deepStrictEqual(c.out, ["REASON=running"]);
    const other = capture();
    assert.strictEqual(R.reserveFixer({ ref: ref("o/fix", 9110) }, other.io), 0, other.err.join("\n"));
  } finally { fs.rmSync(entry); }
});
caseEnd();

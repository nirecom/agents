"use strict";
// Tests: bin/qcd-kpi, bin/lib/qcd-kpi/cli.js, hooks/lib/session-reservations.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, cli, session-reservations, session-census, lock, concurrency
// #3228 detail decision 1: `bin/qcd-kpi reserve-fixer --issue <owner/repo#N>` reserves one fixer slot in the host-wide
// <os.homedir()>/.agents/session-reservations/reservations.json under <file>.lock; `release-fixer --issue` drops it.
// Exit 0 RESERVED=<id> QCD_MAX_FIXER_SESSIONS=<n> | RESERVED=<id> ALREADY=1; exit 4 REASON=not-pm|unknown|no-capacity|busy|running;
// 2 usage. The CLI runs as a child with HOME / USERPROFILE / CLAUDE_CONFIG_DIR pinned to tmp: never the real home.
// Assumed: the caller session is CLAUDE_CODE_SESSION_ID; the KEY=value lines may land on stdout or stderr (searched
// together); --now <ISO> fixes reserved_at / expires_at and the prune clock; a held lock is "<pid>.<hex>" in
// <file>.lock, kept fresh by mtime. Not covered: exit 3 (a write failure) has no portable fixture seam.
// TL3 gap: real PML2 sessions on one host racing reserve-fixer from different repos.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-reserve-"));
const HOME = path.join(TMP, "home");
const TRANSCRIPTS = path.join(TMP, "transcripts");
for (const d of [HOME, TRANSCRIPTS]) fs.mkdirSync(d);
// envRoot(max) -> an AGENTS_MAIN_ROOT whose .env holds only MAX_SESSIONS_PER_HOST=<max>; never the developer's .env.
function envRoot(max) {
  const dir = path.join(TMP, `env-root-${max}`);
  if (!fs.existsSync(dir)) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, ".env"), `MAX_SESSIONS_PER_HOST=${max}\n`); }
  return dir;
}
const RES_DIR = path.join(HOME, ".agents", "session-reservations");
const RES_FILE = path.join(RES_DIR, "reservations.json");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
beforeEach(() => { fs.rmSync(RES_DIR, { recursive: true, force: true }); });

let nSid = 0;
let nDir = 0;
const H120 = 120 * 3600 * 1000;
// pmSid() / wfSid() -> a freshly seeded active PM / plain workflow session.
const pmSid = () => { const sid = P.uuid(0x3228f000 + ++nSid); P.seedPm(sid, P.pm({ id: `pm-resfix${String(nSid).padStart(4, "0")}`, name: "PM-reserve" }), { wfInit: "complete" }); return sid; };
const wfSid = () => { const sid = P.uuid(0x3228f000 + ++nSid); P.seedState(sid, { wfInit: "complete" }); return sid; };
// config(sids | null) -> a fresh CLAUDE_CONFIG_DIR whose sessions/ lists each sid as live (this test's pid).
function config(sids) {
  const dir = path.join(TMP, `cfg-${++nDir}`);
  fs.mkdirSync(dir);
  if (sids !== null) {
    fs.mkdirSync(path.join(dir, "sessions"));
    sids.forEach((sid, i) => fs.writeFileSync(path.join(dir, "sessions", `${i}.json`), JSON.stringify({ sessionId: sid, name: `s${i}`, updatedAt: Date.now(), pid: process.pid })));
  }
  return dir;
}
// envFor(caller, cfg, extra) -> the child env: tmp home, tmp Claude config dir, a .env of max 7, the caller as the session.
function envFor(caller, cfg, extra) {
  const e = Object.assign({}, process.env, {
    HOME, USERPROFILE: HOME, CLAUDE_CONFIG_DIR: cfg, AGENTS_MAIN_ROOT: envRoot(7), AGENTS_STATE_DIR: path.join(TMP, "agents-state"),
    CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS,
  }, extra || {});
  if (!extra || !("MAX_SESSIONS_PER_HOST" in extra)) delete e.MAX_SESSIONS_PER_HOST;
  if (caller) e.CLAUDE_CODE_SESSION_ID = caller; else delete e.CLAUDE_CODE_SESSION_ID;
  return e;
}
const shape = (status, stdout, stderr) => ({ status, out: `${stdout || ""}\n${stderr || ""}` });
// cli(args, env) -> {status, out} of one synchronous run (out = stdout + stderr).
function cli(args, env) {
  const r = spawnSync(process.execPath, [F.CLI, ...args], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  assert.ok(!/Cannot find module|SyntaxError/.test(String(r.stderr)), `the CLI did not load: ${String(r.stderr).slice(0, 300)}`);
  return shape(r.status, r.stdout, r.stderr);
}
// cliAsync(args, env) -> a promise of {status, out}, for the concurrent and lock-wait cases.
function cliAsync(args, env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [F.CLI, ...args], { cwd: TMP, env });
    let stdout = "";
    let stderr = "";
    c.stdout.on("data", (b) => { stdout += b; });
    c.stderr.on("data", (b) => { stderr += b; });
    const kill = setTimeout(() => c.kill(), 60000);
    c.on("close", (status) => { clearTimeout(kill); resolve(shape(status, stdout, stderr)); });
  });
}
const reserve = (issue, env, more) => cli(["reserve-fixer", "--issue", issue, ...(more || [])], env);
const release = (issue, env) => cli(["release-fixer", "--issue", issue], env);
const records = () => JSON.parse(fs.readFileSync(RES_FILE, "utf8")).reservations;
const field = (out, key) => { const m = out.match(new RegExp(`\\b${key}=(\\S+)`)); return m ? m[1] : null; };
function seed(list) { fs.mkdirSync(RES_DIR, { recursive: true }); fs.writeFileSync(RES_FILE, typeof list === "string" ? list : JSON.stringify({ version: 1, reservations: list })); }
function rec(issue, o) {
  const now = Date.now();
  return Object.assign({ id: `${process.pid}.s${++nSid}`, purpose: "qcd-fixer", issue, holder_session: P.uuid(0x3228fe00 + nSid), reserved_at: new Date(now).toISOString(), expires_at: new Date(now + H120).toISOString(), claimed_by: null }, o || {});
}
// pmEnv(extra) -> a caller that is the only live session and an active PM (capacity floor(7 - 0.25) = 6).
const pmEnv = (extra) => { const pm = pmSid(); return envFor(pm, config([pm]), extra); };

caseBegin("reserve-fixer-grants", "bin/lib/qcd-kpi/cli.js");
test("T-V1 with capacity: exit 0, RESERVED=<id> QCD_MAX_FIXER_SESSIONS=<after>, and one record", () => {
  const r = reserve("o/fix#8101", pmEnv());
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(field(r.out, "RESERVED"), r.out);
  assert.strictEqual(field(r.out, "QCD_MAX_FIXER_SESSIONS"), "5", r.out);
  const all = records();
  assert.strictEqual(all.length, 1, JSON.stringify(all));
  assert.strictEqual(all[0].id, field(r.out, "RESERVED"));
  assert.strictEqual(all[0].purpose, "qcd-fixer");
  assert.strictEqual(all[0].issue, "o/fix#8101");
  assert.strictEqual(all[0].claimed_by, null);
});
test("T-V1 counterpart: the issue is normalized to the lower-case refKey", () => {
  const r = reserve("Owner/Repo#7", pmEnv());
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(records()[0].issue, "owner/repo#7");
});
test("T-V2 the same issue twice -> the second run is RESERVED=<same id> ALREADY=1 and adds no record", () => {
  const env = pmEnv();
  const first = reserve("o/fix#8102", env);
  assert.strictEqual(first.status, 0, first.out);
  const second = reserve("o/fix#8102", env);
  assert.strictEqual(second.status, 0, second.out);
  assert.strictEqual(field(second.out, "ALREADY"), "1", second.out);
  assert.strictEqual(field(second.out, "RESERVED"), field(first.out, "RESERVED"));
  assert.strictEqual(records().length, 1);
});
caseEnd();

caseBegin("reserve-fixer-refusals", "bin/lib/qcd-kpi/cli.js");
test("T-V3 no capacity -> exit 4 REASON=no-capacity, listing the valid records and a release-fixer example", () => {
  const held = rec("o/fix#8199");
  seed([held]);
  const r = reserve("o/fix#8103", pmEnv({ AGENTS_MAIN_ROOT: envRoot(2) }));
  assert.strictEqual(r.status, 4, r.out);
  assert.strictEqual(field(r.out, "REASON"), "no-capacity", r.out);
  assert.ok(r.out.includes(`o/fix#8199 reserved_at=${held.reserved_at} expires_at=${held.expires_at} claimed_by=-`), r.out);
  assert.ok(r.out.includes("release-fixer --issue"), r.out);
  assert.strictEqual(field(r.out, "RESERVED"), null, r.out);
  assert.deepStrictEqual(records().map((x) => x.issue), ["o/fix#8199"]);
});
test("T-V4 census unknown (no sessions dir) -> exit 4 REASON=unknown, no record", () => {
  const pm = pmSid();
  const r = reserve("o/fix#8104", envFor(pm, config(null)));
  assert.strictEqual(r.status, 4, r.out);
  assert.strictEqual(field(r.out, "REASON"), "unknown", r.out);
  assert.ok(r.out.includes("release-fixer --issue"), r.out);
  assert.ok(!fs.existsSync(RES_FILE) || records().length === 0);
});
test("T-V5 a caller that is not an active PM -> exit 4 REASON=not-pm; no session id -> not-pm too", () => {
  const wf = wfSid();
  for (const caller of [wf, null]) {
    const r = reserve("o/fix#8105", envFor(caller, config([wf])));
    assert.strictEqual(r.status, 4, `caller=${caller}: ${r.out}`);
    assert.strictEqual(field(r.out, "REASON"), "not-pm", r.out);
  }
  assert.ok(!fs.existsSync(RES_FILE) || records().length === 0);
});
test("T-V5 counterpart: --issue missing -> exit 2 (usage)", () => {
  assert.strictEqual(cli(["reserve-fixer"], pmEnv()).status, 2);
  assert.strictEqual(cli(["release-fixer"], pmEnv()).status, 2);
});
test("T-V5 counterpart: an unparsable reservations file is refused and left untouched", () => {
  seed("{not json");
  const r = reserve("o/fix#8106", pmEnv());
  assert.ok(r.status !== 0 && r.status !== 2, `a refusal, not a grant or a usage error: status ${r.status} ${r.out}`);
  assert.strictEqual(field(r.out, "RESERVED"), null, r.out);
  assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), "{not json");
});
// Parsable JSON whose version / reservations shape is not decision 1's {version: 1, reservations: [...]}.
for (const [name, text] of [
  ["version 2", '{"version":2,"reservations":[]}'],
  ["no version", '{"reservations":[]}'],
  ["reservations an object", '{"version":1,"reservations":{}}'],
  ["no reservations", '{"version":1}'],
  ["a top-level array", "[]"],
]) {
  test(`T-V5 counterpart: a parsable reservations file with ${name} is refused and left untouched`, () => {
    seed(text);
    const r = reserve("o/fix#8106", pmEnv());
    assert.ok(r.status !== 0 && r.status !== 2, `${name}: a refusal, not a grant or a usage error: status ${r.status} ${r.out}`);
    assert.strictEqual(field(r.out, "RESERVED"), null, `${name}: ${r.out}`);
    assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), text, `${name}: the file was rewritten`);
  });
}
caseEnd();

caseBegin("reserve-fixer-lock", "hooks/lib/session-reservations.js");
test("T-V6 a live holder's lock kept fresh past the 15 s wait -> exit 4 REASON=busy, no record", async () => {
  seed([]);
  const lock = `${RES_FILE}.lock`;
  fs.writeFileSync(lock, `${process.pid}.deadbeef`);
  const fresh = setInterval(() => { const t = new Date(); try { fs.utimesSync(lock, t, t); } catch (_) { /* released */ } }, 1000);
  let r;
  try { r = await cliAsync(["reserve-fixer", "--issue", "o/fix#8107"], pmEnv()); } finally { clearInterval(fresh); fs.rmSync(lock, { force: true }); }
  assert.strictEqual(r.status, 4, r.out);
  assert.strictEqual(field(r.out, "REASON"), "busy", r.out);
  assert.deepStrictEqual(records(), []);
});
test("T-V7 two concurrent reserves with one free slot -> exactly one is granted", async () => {
  const env = pmEnv({ AGENTS_MAIN_ROOT: envRoot(2) });
  const rs = await Promise.all(["o/fix#8108", "o/fix#8109"].map((i) => cliAsync(["reserve-fixer", "--issue", i], env)));
  const granted = rs.filter((r) => r.status === 0);
  assert.strictEqual(granted.length, 1, rs.map((r) => r.out).join("\n---\n"));
  const refused = rs.find((r) => r.status !== 0);
  assert.strictEqual(refused.status, 4, refused.out);
  assert.strictEqual(field(refused.out, "REASON"), "no-capacity", refused.out);
  assert.strictEqual(records().length, 1);
});
caseEnd();

caseBegin("release-fixer", "bin/lib/qcd-kpi/cli.js");
test("T-V8 release-fixer drops the record, is idempotent, and the value comes back", () => {
  const env = pmEnv();
  assert.strictEqual(field(reserve("o/fix#8110", env).out, "QCD_MAX_FIXER_SESSIONS"), "5");
  for (let i = 0; i < 2; i++) {
    const r = release("o/fix#8110", env);
    assert.strictEqual(r.status, 0, `release #${i + 1}: ${r.out}`);
  }
  assert.deepStrictEqual(records(), []);
  assert.strictEqual(field(reserve("o/fix#8111", env).out, "QCD_MAX_FIXER_SESSIONS"), "5", "the released slot is free again");
});
test("T-V8 counterpart: a caller that is not a PM may release, and other issues stay", () => {
  seed([rec("o/fix#8112"), rec("o/fix#8113")]);
  const wf = wfSid();
  const r = release("o/fix#8112", envFor(wf, config([wf])));
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(records().map((x) => x.issue), ["o/fix#8113"]);
});
caseEnd();

caseBegin("reserve-fixer-prune", "hooks/lib/session-reservations.js");
test("T-V9 the next reserve drops expired and consumed records; --now fixes the 120 h window", () => {
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const iso = (ms) => new Date(now.getTime() + ms).toISOString();
  const keep = rec("o/fix#8114");
  seed([
    rec("o/fix#8115", { reserved_at: iso(-H120 - 3600e3), expires_at: iso(-3600e3) }),
    rec("o/fix#8116", { claimed_by: P.uuid(0x3228fd01) }),
    keep,
  ]);
  const r = reserve("o/fix#8117", pmEnv(), ["--now", now.toISOString()]);
  assert.strictEqual(r.status, 0, r.out);
  const all = records();
  assert.deepStrictEqual(all.map((x) => x.issue).sort(), ["o/fix#8114", "o/fix#8117"], JSON.stringify(all));
  const mine = all.find((x) => x.issue === "o/fix#8117");
  assert.strictEqual(Date.parse(mine.reserved_at), now.getTime());
  assert.strictEqual(Date.parse(mine.expires_at) - Date.parse(mine.reserved_at), H120);
  assert.deepStrictEqual(all.find((x) => x.id === keep.id), keep);
});
test("T-V9 counterpart: a reserve-written record 1 s inside 120 h still counts; 1 s past 120 h the next reserve drops it", () => {
  const t0 = new Date(Math.floor(Date.now() / 1000) * 1000).getTime();
  const at = (ms) => ["--now", new Date(t0 + ms).toISOString()];
  const env = pmEnv();
  const first = reserve("o/fix#8122", env, at(0));
  assert.strictEqual(field(first.out, "QCD_MAX_FIXER_SESSIONS"), "5", first.out);
  const inside = reserve("o/fix#8123", env, at(H120 - 1000));
  assert.strictEqual(field(inside.out, "QCD_MAX_FIXER_SESSIONS"), "4", `the first record no longer counts: ${inside.out}`);
  assert.deepStrictEqual(records().map((x) => x.issue).sort(), ["o/fix#8122", "o/fix#8123"]);
  const past = reserve("o/fix#8124", env, at(H120 + 1000));
  assert.strictEqual(past.status, 0, past.out);
  assert.deepStrictEqual(records().map((x) => x.issue).sort(), ["o/fix#8123", "o/fix#8124"], JSON.stringify(records()));
});
test("T-V10 two envs differing only in AGENTS_STATE_DIR share one host-wide file", () => {
  const pm = pmSid();
  const cfg = config([pm]);
  const a = reserve("o/fix#8118", envFor(pm, cfg, { AGENTS_STATE_DIR: path.join(TMP, "state-a") }));
  assert.strictEqual(a.status, 0, a.out);
  const b = reserve("o/fix#8118", envFor(pm, cfg, { AGENTS_STATE_DIR: path.join(TMP, "state-b") }));
  assert.strictEqual(b.status, 0, b.out);
  assert.strictEqual(field(b.out, "ALREADY"), "1", b.out);
  assert.strictEqual(records().length, 1);
  for (const d of ["state-a", "state-b"]) assert.ok(!fs.existsSync(path.join(TMP, d, "session-reservations")), `${d} got a reservations dir`);
});
caseEnd();

// An ALREADY reserve renews the unexpired record's expires_at to now + 120 h; an expired one is never renewed.
caseBegin("reserve-fixer-renew", "hooks/lib/session-reservations.js");
const nowSec = () => new Date(Math.floor(Date.now() / 1000) * 1000);
test("T-V11 ALREADY renews expires_at to --now + 120 h, persisted; id, reserved_at, holder_session, claimed_by stay", () => {
  const now = nowSec();
  const iso = (ms) => new Date(now.getTime() + ms).toISOString();
  const old = rec("o/fix#8119", { reserved_at: iso(-H120 + 3600e3), expires_at: iso(3600e3) });
  seed([old]);
  const r = reserve("o/fix#8119", pmEnv(), ["--now", now.toISOString()]);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(field(r.out, "ALREADY"), "1", r.out);
  assert.strictEqual(field(r.out, "RESERVED"), old.id, r.out);
  const all = records();
  assert.strictEqual(all.length, 1, JSON.stringify(all));
  assert.strictEqual(Date.parse(all[0].expires_at), now.getTime() + H120, `not renewed: ${all[0].expires_at}`);
  assert.deepStrictEqual(Object.assign({}, all[0], { expires_at: old.expires_at }), old);
});
test("T-V11 counterpart: an expired record is not renewed; with no capacity the reserve is refused", () => {
  const now = nowSec();
  const old = rec("o/fix#8120", { reserved_at: new Date(now.getTime() - H120 - 1000).toISOString(), expires_at: new Date(now.getTime() - 1000).toISOString() });
  seed([old]);
  const r = reserve("o/fix#8120", pmEnv({ AGENTS_MAIN_ROOT: envRoot(1) }), ["--now", now.toISOString()]);
  assert.strictEqual(r.status, 4, r.out);
  assert.strictEqual(field(r.out, "REASON"), "no-capacity", r.out);
  assert.strictEqual(field(r.out, "ALREADY"), null, r.out);
  assert.ok(!records().some((x) => x.id === old.id && Date.parse(x.expires_at) > now.getTime()), JSON.stringify(records()));
});
test("T-V11 counterpart: an expired record with capacity gets a fresh reservation, not the old id", () => {
  const now = nowSec();
  const old = rec("o/fix#8121", { reserved_at: new Date(now.getTime() - H120 - 1000).toISOString(), expires_at: new Date(now.getTime() - 1000).toISOString() });
  seed([old]);
  const r = reserve("o/fix#8121", pmEnv(), ["--now", now.toISOString()]);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(field(r.out, "ALREADY"), null, r.out);
  assert.notStrictEqual(field(r.out, "RESERVED"), old.id, r.out);
  assert.deepStrictEqual(records().map((x) => x.issue), ["o/fix#8121"]);
});
caseEnd();

// A record of the issue claimed by a running session refuses a 2nd fixer (REASON=running); a dead claimer's is consumed.
caseBegin("reserve-fixer-running", "hooks/lib/session-reservations.js");
for (const [kind, mk] of [["workflow", wfSid], ["pm", pmSid]]) {
  test(`T-V12 a record claimed by a live ${kind} session -> exit 4 REASON=running, listed with a release example, not renewed`, () => {
    const claimer = mk();
    const pm = pmSid();
    const held = rec("o/fix#8125", { claimed_by: claimer });
    seed([held]);
    const r = reserve("o/fix#8125", envFor(pm, config([pm, claimer])));
    assert.strictEqual(r.status, 4, r.out);
    assert.strictEqual(field(r.out, "REASON"), "running", r.out);
    assert.strictEqual(field(r.out, "ALREADY"), null, r.out);
    assert.ok(r.out.includes(`o/fix#8125 reserved_at=${held.reserved_at} expires_at=${held.expires_at} claimed_by=${claimer}`), r.out);
    assert.ok(r.out.includes("release-fixer --issue"), r.out);
    assert.deepStrictEqual(records(), [held]);
  });
}
test("T-V12 counterpart: a record claimed by a dead session is consumed; the reserve is a fresh one", () => {
  const held = rec("o/fix#8126", { claimed_by: P.uuid(0x3228fd02) });
  seed([held]);
  const r = reserve("o/fix#8126", pmEnv());
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(field(r.out, "ALREADY"), null, r.out);
  assert.notStrictEqual(field(r.out, "RESERVED"), held.id, r.out);
  const all = records();
  assert.deepStrictEqual(all.map((x) => [x.issue, x.claimed_by]), [["o/fix#8126", null]], JSON.stringify(all));
});
// #3228 wait state (detail S5-4): a waiting claimer is still running, so its record is not consumed.
test("T-V12 a record claimed by a live session in the wait state -> exit 4 REASON=running, not consumed", () => {
  const claimer = wfSid();
  P.load("hooks/lib/session-wait/write.js").setWait(claimer, [{ repo: "o/fix", number: 8128 }], "user");
  const pm = pmSid();
  const held = rec("o/fix#8127", { claimed_by: claimer });
  seed([held]);
  const r = reserve("o/fix#8127", envFor(pm, config([pm, claimer])));
  assert.strictEqual(r.status, 4, r.out);
  assert.strictEqual(field(r.out, "REASON"), "running", r.out);
  assert.deepStrictEqual(records(), [held]);
});
caseEnd();

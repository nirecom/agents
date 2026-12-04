"use strict";
// Fixture of tests/hooks/feature-3205-pm-id-migration.js (#3205). No case markers.
// Assumed API (detail plan "Local migration and read-time translation" / "Completion record, rejection of reuse, migration command"):
//   hooks/lib/temporary-migrations/pm-id-split/index.js ensureLocal({mode:"auto"|"locked"|"full"});
//   the record <listStateRoots()[0]>/pm-id-migration.json {version:1, local_done_at, notes_done_at, done_at, excluded?};
//   node bin/pm-state migrate-ids [--approve-residue <digest>] / migration-status print KEY=VALUE lines.
// Every case runs in its own pinned state dir (fresh), so a record or a lock of one case never reaches another.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const P = require("../../lib/pm-state-fixture");

const MIG = "hooks/lib/temporary-migrations/pm-id-split/index.js";
const PM_ID_RE = /^pm-[a-z2-7]{10}$/;
const T0 = "2026-12-01T00:00:00.000Z";
let n = 0;
const nextSid = () => P.uuid(0x32050000 + (++n));

// A moveMailbox that throws for the PM-mbx box only: installed before the migration module loads, so a
// destructured require sees it too. Every other box moves for real.
const MB = require(path.join(P.ROOT, "bin", "lib", "pm-notify", "mailbox.js"));
const realMove = MB.moveMailbox;
MB.moveMailbox = (from, to) => {
  if (String(from).toLowerCase() === "pm-mbx") throw new Error("fixture: mailbox move refused");
  return realMove(from, to);
};

function ensure(mode) {
  const fn = P.load(MIG).ensureLocal;
  assert.strictEqual(typeof fn, "function", `${MIG} does not export ensureLocal`);
  return fn({ mode: mode || "auto" });
}
const scan = () => P.load("hooks/pm-session/scan.js");
const pmLock = () => P.load("hooks/pm-session/pm-lock.js");

// fresh(fn) — fn runs against an empty, pinned state dir; the pins come back after, even on a throw.
function fresh(fn) {
  const saved = { s: process.env.WORKFLOW_STATE_DIR, p: process.env.WORKFLOW_PLANS_DIR };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-id-mig-"));
  for (const d of ["state", "plans"]) fs.mkdirSync(path.join(dir, d));
  process.env.WORKFLOW_STATE_DIR = path.join(dir, "state");
  process.env.WORKFLOW_PLANS_DIR = path.join(dir, "plans");
  const done = () => {
    process.env.WORKFLOW_STATE_DIR = saved.s;
    process.env.WORKFLOW_PLANS_DIR = saved.p;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  let r;
  try { r = fn(); } catch (e) { done(); throw e; }
  if (r && typeof r.then === "function") return r.finally(done);
  done();
  return r;
}

const recPath = () => path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json");
const record = () => { try { return JSON.parse(fs.readFileSync(recPath(), "utf8")); } catch (_) { return null; } };
const writeRecord = (o) => fs.writeFileSync(recPath(), JSON.stringify(Object.assign({ version: 1 }, o)));
const bytes = (sid) => fs.readFileSync(P.statePath(sid), "utf8");

// legacy(tag, extra) -> sid of an unmigrated PM state (tag shape) with extra fields merged into pm.
function legacy(tag, extra, sid) {
  const s = sid || nextSid();
  const rest = Object.assign({}, extra || {});
  const issues = rest.issues || [];
  delete rest.issues;
  P.seedPm(s, Object.assign(P.pm({ tag, issues }), rest));
  return s;
}
// migrated(id, name, legacyTags, extra) -> sid of a PM state already in the id shape.
function migrated(id, name, legacyTags, extra) {
  const s = nextSid();
  P.seedPm(s, Object.assign(P.pm({ id, name, legacy_tags: legacyTags, issues: [] }), extra || {}));
  return s;
}
// notesSession(tag) -> sid of a plain (non-PM) session holding an old-shape notification and owner record.
function notesSession(tag, num) {
  const s = nextSid();
  const st = P.seedState(s);
  const issue = `o/r#${num || 1}`;
  st.pm_notifications = [{ id: `note-${s.slice(0, 8)}`, point: "start", issue, at: T0, from_session: s, result: "undelivered", to_tag: tag }];
  st.pm_owner_records = { [issue]: { tag, at: T0 } };
  P.writeRaw(s, st);
  return s;
}
const isMigrated = (sid) => { const pm = P.readPm(sid); return Boolean(pm && typeof pm.id === "string" && PM_ID_RE.test(pm.id)); };
const notesMigrated = (sid) => {
  const st = P.raw(sid);
  const note = (st.pm_notifications || [])[0] || {};
  const rec = Object.values(st.pm_owner_records || {})[0] || {};
  return !("to_tag" in note) && !("tag" in rec) && typeof note.to_pm_id === "string" && "pm_id" in rec;
};

const boxDir = () => path.join(process.env.WORKFLOW_STATE_DIR, "pm-mailbox");
function seedBox(name) {
  fs.mkdirSync(boxDir(), { recursive: true });
  fs.writeFileSync(path.join(boxDir(), `${name}.jsonl`), `${JSON.stringify({ id: `box-${name}`, point: "start", issue: "o/r#1", at: T0 })}\n`);
}
const boxExists = (name) => fs.existsSync(path.join(boxDir(), `${name}.jsonl`));

// cli(args, opts) -> {status, out, kv} of node bin/pm-state <args> against the pinned state dir.
function childEnv() {
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  return env;
}
function kvOf(out) {
  const kv = {};
  for (const line of String(out).split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (m && !(m[1] in kv)) kv[m[1]] = m[2];
  }
  return kv;
}
function cli(args) {
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "pm-state"), ...args], { encoding: "utf8", env: childEnv(), cwd: os.tmpdir(), timeout: 60000 });
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  return { status: r.status, out, kv: kvOf(r.stdout || ""), lines: String(r.stdout || "").split(/\r?\n/) };
}
// cliAsync(args) -> Promise of the same shape (the waiting cases release a lock while the child runs).
function cliAsync(args) {
  return new Promise((resolve) => {
    const c = cp.spawn(process.execPath, [path.join(P.ROOT, "bin", "pm-state"), ...args], { env: childEnv(), cwd: os.tmpdir() });
    let so = "";
    let se = "";
    c.stdout.on("data", (d) => { so += d; });
    c.stderr.on("data", (d) => { se += d; });
    c.on("close", (status) => resolve({ status, out: so + se, kv: kvOf(so), lines: so.split(/\r?\n/) }));
  });
}

// withClock(cond, fn) — Date.now jumps 10 s ahead once cond() holds (the migration's deadline has passed).
function withClock(cond, fn) {
  const real = Date.now;
  Date.now = () => real() + (cond() ? 10000 : 0);
  try { return fn(); } finally { Date.now = real; }
}
// withRenameHook(onRename, fn) — onRename(to) runs after each fs.renameSync the code under test makes.
function withRenameHook(onRename, fn) {
  const real = fs.renameSync;
  fs.renameSync = function hooked(from, to) {
    const r = real.apply(fs, arguments);
    onRename(String(to));
    return r;
  };
  try { return fn(); } finally { fs.renameSync = real; }
}
// withOpenLog(fn) -> the paths fs.openSync was called with while fn ran.
function withOpenLog(fn) {
  const real = fs.openSync;
  const seen = [];
  fs.openSync = function logged(p) { seen.push(String(p)); return real.apply(fs, arguments); };
  try { fn(); } finally { fs.openSync = real; }
  return seen;
}

// lockFile(file, pid) — a lock held by pid; a live pid (this process) is busy, a dead one is provably gone.
const DEAD_PID = 2147480000;
function lockFile(file, pid, extra) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(Object.assign({ pid, host: os.hostname(), at: new Date().toISOString() }, extra || {})));
}
const pmLockPath = () => path.join(process.env.WORKFLOW_STATE_DIR, "pm.lock");
const stateLockPath = (sid) => `${P.statePath(sid)}.lock`;
const liveStart = () => require(path.join(P.ROOT, "hooks", "lib", "process-start-time")).selfStartTimeMs();

module.exports = {
  P, MIG, PM_ID_RE, T0, nextSid, ensure, scan, pmLock, fresh, recPath, record, writeRecord, bytes, legacy, migrated,
  notesSession, isMigrated, notesMigrated, boxDir, seedBox, boxExists, cli, cliAsync, withClock, withRenameHook,
  withOpenLog, DEAD_PID, lockFile, pmLockPath, stateLockPath, liveStart,
};

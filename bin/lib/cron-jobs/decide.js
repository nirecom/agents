"use strict";
// What this PC does about the cron jobs of a repo (#3383). keyGate answers whether one key lets its measurements run; decideHost
// answers what becomes of the timer:
//   run: keep the timer and measure    release: remove the timer
//   hold: keep the timer, measure nothing until a person acts    skip: change nothing at this start
// The prefix of decideHost's reason names what decided: uninstalled, key, record, pm or identifier.

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const files = require("../../../hooks/lib/cron-jobs/files");
const targets = require("../../../hooks/lib/cron-jobs/target-repo");
// Loaded on use: a duties slot process asks keyGate without the PM readers (#3056).
const pml2Of = (...args) => require("../../../hooks/pm-session/pml2").pml2Of(...args);

const QCD_KEY = "RUN_QCD_KPI";
const DEBT_KEY = "RUN_AUDIT_TEST_DEBT";
const DEBT_MIN_SECONDS = 3600;
const TOTAL_TIMEOUT_MS = 120000;
const VERSION = 1;
const PM_WAY_OUT = "restore the origin of the main checkout, or run /pm-init in a new session of the main checkout";

const settingOf = (key) => files.configValue(key).trim().toLowerCase();

// durationTotal() -> {ok, total_seconds, files, missing, reason} from test-duration-total.sh.
function durationTotal() {
  const { bashPath } = require("../bash-path");
  const slashed = (p) => p.replace(/\\/g, "/");
  const r = spawnSync(bashPath(), [slashed(path.join(__dirname, "test-duration-total.sh")), slashed(files.mainCheckout())], {
    encoding: "utf8", timeout: TOTAL_TIMEOUT_MS, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  const m = /^total_seconds=(\d+) files=(\d+) missing=(\d+)\r?$/m.exec(r.stdout || "");
  if (r.status === 0 && m) return { ok: true, total_seconds: Number(m[1]), files: Number(m[2]), missing: Number(m[3]), reason: "ok" };
  const why = r.error ? r.error.code || r.error.message : String(r.stderr || "").trim().split(/\r?\n/).pop() || `exit ${r.status}`;
  return { ok: false, total_seconds: 0, files: 0, missing: 0, reason: why };
}

function autoGate(key, { pms, repoNames }, deps) {
  if (key === QCD_KEY) {
    const hasPml2 = deps.hasPml2 || (() => repoNames.some((n) => pml2Of(n, pms)));
    return hasPml2() ? { on: true, reason: null } : { on: false, reason: `${key}=auto: this PC has no PML2 of the repo` };
  }
  const total = (deps.durationTotal || durationTotal)();
  if (!total.ok) return { on: false, reason: `${key}=auto: the test times cannot be read (${total.reason})` };
  if (total.total_seconds > DEBT_MIN_SECONDS) return { on: true, reason: null };
  return { on: false, reason: `${key}=auto: the tests take ${total.total_seconds} s, not over ${DEBT_MIN_SECONDS} s` };
}

// keyGate(key, {pms, repoNames}, deps) -> {on, off, reason}: off is true only for an explicit "off".
// deps.hasPml2() answers RUN_QCD_KPI=auto in place of pms and repoNames.
function keyGate(key, { pms, repoNames }, deps = {}) {
  const value = settingOf(key);
  if (value === "off") return { on: false, off: true, reason: `${key}=off` };
  if (value === "on") return { on: true, off: false, reason: null };
  const got = autoGate(key, { pms, repoNames }, deps);
  const unknown = value === "" || value === "auto" ? null : `${key} is not auto, on or off; it is read as auto`;
  return { on: got.on, off: false, reason: [unknown, got.reason].filter(Boolean).join("; ") || null };
}

// saveLastRead keeps the newest answer origin gave; a reading that gave none leaves the older one. It is a cache, so a
// failed write changes nothing.
function saveLastRead(last, repo, answer, now) {
  const answered = answer.state === "record" || answer.state === "empty";
  const old = last || { repo: null, state: null, record: null, read_at: null };
  const next = { v: VERSION, repo: repo || old.repo || null, state: old.state, record: old.record, read_at: old.read_at };
  if (answered) Object.assign(next, { state: answer.state, record: answer.record, read_at: now.toISOString() });
  if (!answered && next.repo === old.repo) return;
  try { files.writeLastRead(next); } catch (_) { /* the next reading saves it */ }
}

// ownRecord(me, names, pms, now) -> the record this PC writes, for its PML2 of the repo when it has one.
function ownRecord(me, names, pms, now) {
  const pml2 = names.map((n) => pml2Of(n, pms)).find(Boolean);
  return { v: VERSION, pc: me, pm: { id: (pml2 || pms[0]).id, level: pml2 ? "pml2" : "pml1" }, at: now.toISOString() };
}

function byRecord(record, me) {
  return record.pc === me
    ? { action: "run", reason: "record: this PC is the repo primary host", record }
    : { action: "release", reason: "record: another PC is the repo primary host", record };
}

// byLastRead: origin cannot be read, so the last answer it gave decides; without one nothing is changed.
function byLastRead(read, last, me, pms) {
  const away = `record: origin cannot be read (${read.reason})`;
  if (last && last.state === "record" && last.record) {
    return last.record.pc === me
      ? { action: "run", reason: `${away}; this PC was the repo primary host at the last reading`, record: last.record }
      : { action: "skip", reason: `${away}; another PC was the repo primary host at the last reading`, record: last.record };
  }
  if (last && last.state === "empty" && pms.length > 0) {
    return { action: "run", reason: `${away}; no PC was recorded at the last reading, and this PC has a PM of the repo`, record: null };
  }
  return { action: "skip", reason: away, record: null };
}

// claim: writes this PC once, then follows what origin holds. Without a readable answer this PC measures anyway: a day
// measured twice can be told apart later, a day nobody measured is lost.
async function claim(ctx, read, own) {
  const wrote = await ctx.writeRecord({ repoDir: ctx.dir, record: own, expectedOid: read.oid });
  const { reread } = wrote;
  ctx.save(reread);
  if (reread.state === "record") return byRecord(reread.record, own.pc);
  const why = [wrote.reason, reread.reason].filter(Boolean).join("; ") || "origin did not keep it";
  return { action: "run", reason: `record: this PC could not be recorded as the repo primary host, so another PC may run too (${why})`, record: null };
}

async function byPms(ctx, read, { pms, unknown }) {
  const none = read.state === "no-origin" ? "the repository has no origin" : "no PC is recorded";
  if (pms.length > 0) {
    if (ctx.write && read.state === "empty") return claim(ctx, read, ownRecord(ctx.me, ctx.names, pms, ctx.now));
    return { action: "run", reason: `pm: ${none}, and this PC has a PM of the repo`, record: null };
  }
  if (unknown.length > 0) {
    return { action: "hold", reason: `pm: ${none}, and the repo of these PMs is unknown: ${unknown.join(", ")}; ${PM_WAY_OUT}`, record: null };
  }
  return { action: "release", reason: `pm: ${none}, and this PC has no PM of the repo`, record: null };
}

async function byHost({ now, repoDir, write }, deps) {
  const id = files.pcIdentifier({ create: Boolean(write) });
  if (id.id === null && id.reason !== null) return { action: "skip", reason: `identifier: ${id.reason}`, record: null };
  const shared = deps.readRecord && deps.writeRecord ? deps : { ...require("./primary-host"), ...deps };
  const dir = repoDir || files.mainCheckout();
  const target = await (deps.targetRepo || targets.targetRepo)({ repoDir: dir });
  const found = await (deps.targetPms || targets.targetPms)({ repoDir: dir, target });
  const last = files.readLastRead();
  const read = await shared.readRecord({ repoDir: dir });
  const save = (answer) => saveLastRead(files.readLastRead(), target.names.find(targets.isForgeName), answer, now);
  save(read);
  const ctx = { dir, now, write, me: id.id, names: target.names, save, writeRecord: shared.writeRecord };
  if (read.state === "record") return byRecord(read.record, id.id);
  if (read.state === "unreadable") return byLastRead(read, last, id.id, found.pms);
  return byPms(ctx, read, found);
}

// decideHost({now, repoDir, write}, deps) -> {action, reason, record}. write false neither creates the PC identifier nor
// writes the shared record. Both keys off release the timer whatever the rest says, and leave the record as it is.
async function decideHost({ now, repoDir, write }, deps = {}) {
  if (files.readUninstalled().present) {
    return { action: "release", reason: "uninstalled: the cron jobs were uninstalled on this PC; re-run the installer to use them again", record: null };
  }
  const got = await byHost({ now: new Date(now), repoDir, write }, deps);
  if (settingOf(QCD_KEY) !== "off" || settingOf(DEBT_KEY) !== "off") return got;
  return { action: "release", reason: `key: ${QCD_KEY} and ${DEBT_KEY} are both off`, record: got.record };
}

module.exports = { keyGate, decideHost };

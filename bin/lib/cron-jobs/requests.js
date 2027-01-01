"use strict";
// Handles the requests the PM commands left (#3383): moves the shared record to this PC, or empties it, oldest request
// first, under change.lock of the caller. The shared record and the OS timer are two results: a timer that cannot be
// registered never stops the change of the record; it keeps the request, whose last_error the next PM block shows.
// The timer belongs to the caller: deps.registerTimer({op, at}) -> {ok, reason} (sync or async) is called at most once
// a request, before the record is written.

const fs = require("node:fs");
const path = require("node:path");
const enqueue = require("../../../hooks/lib/cron-jobs/enqueue");
const files = require("../../../hooks/lib/cron-jobs/files");
const jobLog = require("../../../hooks/lib/cron-jobs/job-log");
const targets = require("../../../hooks/lib/cron-jobs/target-repo");
const scan = require("../../../hooks/pm-session/scan");
const { withPmLock, PmLockBusy } = require("../../../hooks/pm-session/pm-lock");

const PM_LOCK_WAIT_MS = 10000;
const RECORD_BUDGET_MS = 60000;
const GIVE_UP_MS = 7 * 24 * 3600 * 1000;
const REDO_LIMIT = 3;
const REASON_MAX = 300;
const VERSION = 1;
const OPS = ["init", "promote", "remove"];
const LEVELS = ["pml1", "pml2"];
const KEYS = ["RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT"];

const oneLine = (text) => String(text || "").replace(/\s+/g, " ").trim().slice(0, REASON_MAX);

function log(row) {
  try { jobLog.appendDecision(row); } catch (_) { /* the log never stops a request */ }
}

function requestNames() {
  try { return fs.readdirSync(files.requestsDir()).filter((n) => n.endsWith(".json")); } catch (_) { return []; }
}

// parse(name) -> {name, file, value, ms} or {name, bad}.
function parse(name) {
  const file = path.join(files.requestsDir(), name);
  const { present, value, reason } = files.readJson(file);
  if (!present) return null;
  if (value === null) return { name, bad: reason };
  const ms = Date.parse(value.at);
  const known = OPS.includes(value.op) && typeof value.pm_id === "string" && Number.isFinite(ms)
    && (value.op === "remove" || LEVELS.includes(value.level));
  return known ? { name, file, value, ms } : { name, bad: `${name} is not a request this version knows` };
}

// snapshot(ctx) -> {requests, pms, unknown, alive}, all read in one hold of the PM lock; null while the lock is busy.
function snapshot(ctx) {
  try {
    return withPmLock(() => {
      enqueue.settlePending({ entriesReport: ctx.entriesReport });
      const report = ctx.entriesReport();
      const parsed = requestNames().filter((n) => !n.endsWith(".pending.json")).map(parse).filter(Boolean);
      for (const p of parsed.filter((x) => x.bad && !ctx.reported.has(x.name))) {
        ctx.reported.add(p.name);
        log({ request: p.name, result: "skipped", reason: p.bad });
      }
      return {
        requests: parsed.filter((p) => !p.bad).sort((a, b) => a.ms - b.ms || (a.name < b.name ? -1 : 1)),
        ...targets.targetPms({ repoDir: ctx.dir, entriesReport: report, target: ctx.target }),
        alive: new Set(scan.listActivePms(report.entries).map((p) => p.id)),
        unreadable: report.unreadable.length > 0,
      };
    }, { waitMs: ctx.pmLockWaitMs });
  } catch (e) {
    if (e instanceof PmLockBusy) return null;
    throw e;
  }
}

// shared(ctx, op, args): one call to the shared record, charged to the 60 s all requests of this run have together.
async function shared(ctx, op, args) {
  if (ctx.recordMs >= RECORD_BUDGET_MS) throw new Error(`the shared record took over ${RECORD_BUDGET_MS / 1000} s; the rest waits for the next start`);
  const from = Date.now();
  try { return await ctx[op]({ repoDir: ctx.dir, ...args }); } finally { ctx.recordMs += Date.now() - from; }
}

const holds = (read, next) => (next === null
  ? read.state === "empty"
  : read.state === "record" && read.record.pc === next.pc && read.record.at === next.at
    && read.record.pm.id === next.pm.id && read.record.pm.level === next.pm.level);

// changeRecord(ctx, snap, judge, beforeWrite) -> {end, reason}. judge(read, snap) answers {end, reason} to stop, or
// {next} to write. Only a record that differs from the one judged is a lost race and judged again; what the push
// reported is not used.
async function changeRecord(ctx, snap, judge, beforeWrite = () => {}) {
  let read = await shared(ctx, "readRecord");
  let seen = snap;
  for (let redo = 0; ; redo += 1) {
    const verdict = judge(read, seen);
    if (verdict.next === undefined) return verdict;
    await beforeWrite();
    const wrote = await shared(ctx, "writeRecord", { record: verdict.next, expectedOid: read.oid });
    const { reread } = wrote;
    if (holds(reread, verdict.next)) return { end: "changed", reason: null };
    const why = wrote.reason || reread.reason;
    if (reread.state === "unreadable" || (reread.state === read.state && reread.oid === read.oid)) {
      return { end: "failed", reason: `the shared record was not changed (${why || "origin did not take the change"})` };
    }
    if (redo >= REDO_LIMIT) return { end: "failed", reason: `another PC changed the shared record ${redo + 1} times during this request` };
    read = reread;
    seen = snapshot(ctx) || seen;
  }
}

// standing(req, snap) -> null while the request's PM is an active PM of the target repo, else how the request ends.
function standing(req, snap) {
  const id = req.value.pm_id;
  if (snap.pms.some((p) => p.id === id)) return null;
  if (snap.alive.has(id) ? snap.unknown.length > 0 : snap.unreadable) {
    return { end: "waiting", reason: `the PM cannot be judged yet: ${snap.unknown.join(", ")}` };
  }
  return { end: "dropped", reason: "the PM has ended or works on another repo" };
}

function judgeCharge(req, me, read, snap) {
  const stop = standing(req, snap);
  if (stop) return stop;
  if (read.state === "unreadable") return { end: "failed", reason: `the shared record cannot be read (${read.reason})` };
  if (read.state === "no-origin") return { end: "held", reason: "the repository has no origin, so no shared record is kept" };
  const { op, level, pm_id: id } = req.value;
  const next = { v: VERSION, pc: me, pm: { id, level }, at: new Date(req.ms).toISOString() };
  if (read.state === "empty") return { next };
  const { record } = read;
  if (op === "init") {
    if (record.pc === me) return { end: "held", reason: null };
    return level === "pml2" && record.pm.level === "pml1" ? { next } : { end: "dropped", reason: "another PC is the repo primary host" };
  }
  if (Date.parse(record.at) > req.ms) return { end: "dropped", reason: "the shared record is newer than the request" };
  return holds(read, next) ? { end: "held", reason: null } : { next };
}

function judgeRemove(me, read, snap) {
  if (read.state === "unreadable") return { end: "failed", reason: `the shared record cannot be read (${read.reason})` };
  if (read.state !== "record" || read.record.pc !== me) return { end: "dropped", reason: "this PC is not in the shared record" };
  if (snap.pms.length > 0) return { end: "dropped", reason: "this PC still has a PM of the repo" };
  if (snap.unknown.length > 0) return { end: "waiting", reason: `the repo of these PMs is unknown: ${snap.unknown.join(", ")}` };
  return { next: null };
}

// askTimer(ctx, req) -> {ok, reason}: whether this PC's timer is registered; it says nothing about who is in charge.
async function askTimer(ctx, req) {
  if (KEYS.every((k) => files.configValue(k).trim().toLowerCase() === "off")) return { ok: true, reason: `${KEYS.join(" and ")} are off, so no timer is needed` };
  if (!ctx.registerTimer) return { ok: false, reason: "this start of the cron jobs cannot register the timer" };
  try {
    const r = await ctx.registerTimer({ op: req.value.op, at: req.value.at });
    return r && r.ok ? { ok: true, reason: r.reason || null } : { ok: false, reason: (r && r.reason) || "the timer could not be registered" };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

async function vacate(ctx, snap) {
  const id = files.pcIdentifier();
  if (id.id === null) return id.reason ? { end: "failed", reason: id.reason } : { end: "dropped", reason: "this PC has no identifier, so no record names it" };
  return changeRecord(ctx, snap, (read, seen) => judgeRemove(id.id, read, seen));
}

// takeCharge(ctx, req, snap) -> {charge: {end, reason}, timer: {ok, reason} | null}.
async function takeCharge(ctx, req, snap) {
  const only = (end, reason) => ({ charge: { end, reason }, timer: null });
  if (ctx.now - req.ms > GIVE_UP_MS) return only("dropped", "the request is older than 7 days");
  const stop = standing(req, snap);
  if (stop) return { charge: stop, timer: null };
  files.liftUninstalled({ before: req.value.at });
  if (files.readUninstalled().present) return only("dropped", "the cron jobs were uninstalled after the request");
  const me = files.pcIdentifier({ create: true });
  if (me.id === null) return only("failed", me.reason);
  let timer = null;
  const register = async () => { timer = timer || await askTimer(ctx, req); };
  let charge;
  try {
    charge = await changeRecord(ctx, snap, (read, seen) => judgeCharge(req, me.id, read, seen), register);
    if (charge.end === "held") await register();
    const after = charge.end === "changed" ? snapshot(ctx) : null;
    const gone = after && standing(req, after);
    if (gone && gone.end === "dropped") charge = await vacate(ctx, after);
  } catch (e) {
    charge = { end: "failed", reason: e.message };
  }
  return { charge, timer };
}

async function handle(ctx, req, snap) {
  const mark = files.readUninstalled();
  if (mark.readable && req.ms < Date.parse(mark.at)) return { charge: { end: "dropped", reason: "the cron jobs were uninstalled after the request" }, timer: null };
  if (req.value.op !== "remove") return takeCharge(ctx, req, snap);
  if (snap.pms.length > 0) return { charge: { end: "dropped", reason: "this PC still has a PM of the repo" }, timer: null };
  return { charge: await vacate(ctx, snap), timer: null };
}

// finish(req, {charge, timer}) -> whether the request is over. A dropped request needs no timer; a waiting one failed
// at nothing, so it only tells why.
function finish(req, { charge, timer }) {
  const failed = charge.end === "failed" || (charge.end !== "dropped" && timer !== null && !timer.ok);
  const reasons = [charge.end === "failed" || charge.end === "waiting" ? charge.reason : null, timer && !timer.ok ? `timer: ${timer.reason}` : null];
  const over = !failed && charge.end !== "waiting";
  log({
    request: req.name, op: req.value.op, result: over ? "done" : "kept",
    charge: charge.end, charge_reason: charge.reason, timer: timer ? timer.ok : null, timer_reason: timer ? timer.reason : null,
  });
  if (over) fs.rmSync(req.file, { force: true });
  // An uninstall deletes the requests; one it took away meanwhile must not come back.
  else if (fs.existsSync(req.file)) {
    const attempts = (Number.isInteger(req.value.attempts) ? req.value.attempts : 0) + (failed ? 1 : 0);
    files.writeJson(req.file, { ...req.value, attempts, last_error: oneLine(reasons.filter(Boolean).join("; ")) });
  }
  return over;
}

// processRequests({now, repoDir}, {readRecord, writeRecord, registerTimer, targetRepo, entriesReport, pmLockWaitMs}) ->
// {processed, remaining}: how many requests are over, and how many request files stay. The caller holds change.lock. The PM
// lock is held only while the requests and the PM states are read, never during a call to origin.
async function processRequests({ now = Date.now(), repoDir } = {}, deps = {}) {
  if (requestNames().length === 0) return { processed: 0, remaining: 0 };
  const dir = repoDir || files.mainCheckout();
  const host = deps.readRecord && deps.writeRecord ? deps : { ...require("./primary-host"), ...deps };
  const given = deps.entriesReport || scan.listPmFilesReport;
  const ctx = {
    dir, now: new Date(now).getTime(), recordMs: 0, reported: new Set(),
    readRecord: host.readRecord, writeRecord: host.writeRecord, registerTimer: deps.registerTimer,
    target: await (deps.targetRepo || targets.targetRepo)({ repoDir: dir }),
    entriesReport: typeof given === "function" ? given : () => given,
    pmLockWaitMs: Number.isFinite(deps.pmLockWaitMs) ? Math.min(deps.pmLockWaitMs, PM_LOCK_WAIT_MS) : PM_LOCK_WAIT_MS,
  };
  const handled = new Set();
  let processed = 0;
  // Read again before every request: a PM command may have changed the requests or its PM during the last push.
  for (let snap = snapshot(ctx); snap !== null; snap = snapshot(ctx)) {
    const req = snap.requests.find((r) => !handled.has(r.name));
    if (!req) break;
    handled.add(req.name);
    let result;
    try { result = await handle(ctx, req, snap); } catch (e) { result = { charge: { end: "failed", reason: e.message }, timer: null }; }
    try { if (finish(req, result)) processed += 1; } catch (e) { log({ request: req.name, result: "kept", reason: e.message }); }
  }
  return { processed, remaining: requestNames().length };
}

module.exports = { processRequests };

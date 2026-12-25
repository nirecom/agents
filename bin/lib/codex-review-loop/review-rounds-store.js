"use strict";
// bin/lib/codex-review-loop/review-rounds-store.js — the only owner of the review record file and
// its side files (#2938 D1 / D2 / D2a). Everything lives in the control dir of the first sid of
// the session chain; appendRow is the only writer of a row.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const rounds = require("./review-rounds");

const HOOKS = path.resolve(__dirname, "..", "..", "..", "hooks");
const readReentry = (sid, format) => require(path.join(HOOKS, "workflow-state", "reentry")).readReentry(sid, format);
const LOCK_WAIT_MS = 10000;
const LOCK_STALE_MS = 60000;

class StoreError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const firstSid = (sid) => require(path.join(HOOKS, "workflow-state", "state-ancestry")).resolveFirstSid(sid);

// files(sid, format, {forWrite}) — every path of the record of format, in the first sid's control dir.
function files(sid, format, opts) {
  if (typeof format !== "string" || !/^[a-z][a-z-]*$/.test(format)) throw new StoreError(4, `invalid format: ${format}`);
  const cd = require(path.join(HOOKS, "workflow-state", "state-io", "control-dir"));
  const fsid = firstSid(sid);
  const dir = opts && opts.forWrite ? cd.sessionControlDir(fsid, { forWrite: true }) : cd.getSessionControlDir(fsid);
  const base = path.join(dir, `${format}-review-rounds`);
  return {
    dir, firstSid: fsid,
    record: path.join(dir, `${format}-review-rounds.jsonl`),
    lock: path.join(dir, `${format}-review-rounds.jsonl.lock`),
    // Left by the CC-fallback route retired in #2478; preflight only detects and deletes them.
    legacy: [`${base}-fallback-pending.json`, `${base}-fallback-discarded.json`],
    unrecorded: `${base}-unrecorded.jsonl`,
    gapAccepted: `${base}-gap-accepted.jsonl`,
    inflightRe: new RegExp(`^${format}-review-rounds-inflight-([0-9a-f]+)\\.json$`),
    inflight: (runId) => `${base}-inflight-${runId}.json`,
  };
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const nowIso = () => new Date().toISOString();
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

function withLock(lockPath, fn) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lockPath, "wx"));
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try {
        if (Date.now() - fs.statSync(lockPath).mtimeMs > LOCK_STALE_MS) { fs.rmSync(lockPath, { force: true }); continue; }
      } catch { /* the holder released it meanwhile */ }
      if (Date.now() > deadline) throw new StoreError(4, `review record lock is held: ${lockPath}`);
      sleep(25);
    }
  }
  try { return fn(); } finally { fs.rmSync(lockPath, { force: true }); }
}

// readRows(sid, format, {strict}) -> {parsed, unreadable}. A missing record is empty; strict
// rethrows any other read error (an unreadable record cannot derive anything).
function readRows(sid, format, opts) {
  let text = "";
  try {
    text = fs.readFileSync(files(sid, format).record, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT" && opts && opts.strict) throw e;
  }
  const parsed = [];
  let unreadable = 0;
  for (const l of text.split(/\r?\n/)) {
    if (!l.trim()) continue;
    try { parsed.push(JSON.parse(l)); } catch { unreadable += 1; }
  }
  return { parsed, unreadable, torn: text.length > 0 && !text.endsWith("\n") };
}

// hasRun({sid, format, runId}) — whether a row of runId is in the record (#2478 C1). A missing
// record holds none; an unreadable one cannot answer and is a HALT (4).
function hasRun({ sid, format, runId }) {
  let rows;
  try {
    rows = readRows(sid, format, { strict: true }).parsed;
  } catch (e) {
    if (e instanceof StoreError) throw e;
    throw new StoreError(4, `the review record cannot be read (${e.message})`);
  }
  return rows.some((r) => r && r.run_id === runId);
}

const lastRow = (parsed) => {
  for (let i = parsed.length - 1; i >= 0; i--) {
    const r = parsed[i];
    if (r && (rounds.isLegacy(r) || Number.isInteger(r.round))) return r;
  }
  return null;
};

// readReentryOrRefuse(stateSid, format) — the reentry of format's step; an unreadable state is code 1.
function readReentryOrRefuse(stateSid, format) {
  const rr = readReentry(stateSid, format);
  if (rr.state === "unreadable") {
    throw new StoreError(1, `REASON=reentry-unreadable: the workflow state of ${stateSid} cannot be read; no review round is recorded`);
  }
  return rr;
}

// reviewFacts(input) -> {open_high?, head?, cap?}: what the held guidance (#3267 S10) and the round budget
// (#2929) compare against, kept only when the caller gave them, so a row never carries an invented value.
function reviewFacts(input) {
  const out = {};
  if (Number.isInteger(input.cap) && input.cap > 0) out.cap = input.cap;
  if (Number.isInteger(input.open_high) && input.open_high >= 0) out.open_high = input.open_high;
  if (typeof input.head === "string" && /^[0-9a-f]{7,64}$/.test(input.head)) out.head = input.head;
  return out;
}

// appendRow(input) — input: {sid, format, round, exit, verdict, source, run_id, fingerprint,
// writer_sid, state_sid, untilSeq, untilAt, reentry?, reentry_cause?, skipIf?}. untilSeq null stamps
// the stream head; a replayed parked row's reentry pins its park-time window (else the current one);
// skipIf(parsed) returning a row skips the append under the same lock. A pm-review caller passes
// counter_round instead of round, and its rows keep that column (#3144).
function appendRow(input) {
  const f = files(input.sid, input.format, { forWrite: true });
  return withLock(f.lock, () => {
    const cur = readRows(input.sid, input.format, { strict: true });
    const hit = input.skipIf ? input.skipIf(cur.parsed) : null;
    if (hit) return hit;
    const rr = readReentryOrRefuse(input.state_sid, input.format);
    const prev = lastRow(cur.parsed);
    const fp = input.fingerprint || null;
    const prevFp = prev ? prev.fingerprint || null : null;
    const pinned = Number.isInteger(input.reentry);
    const reentry = pinned ? input.reentry : rr.reentry;
    const cause = pinned ? input.reentry_cause : rr.cause;
    const scoped = input.scope !== undefined;
    if (scoped && !rounds.SCOPES.includes(input.scope)) throw new StoreError(2, `--scope must be one of ${rounds.SCOPES.join("|")}: ${input.scope}`);
    const row = {
      schema_version: scoped ? 3 : 2, format: input.format, reentry, reentry_cause: reentry ? cause || "" : "",
      round: input.round === undefined ? input.counter_round : input.round,
      ...(scoped ? { scope: input.scope } : {}),
      state_sid: input.state_sid, event_seq: Number.isInteger(input.untilSeq) ? input.untilSeq : rr.headSeq,
      fingerprint: fp, fingerprint_changed: prev && fp !== null && prevFp !== null ? fp !== prevFp : null,
      verdict: input.verdict, exit: input.exit === undefined ? null : input.exit, source: input.source,
      run_id: input.run_id || null, writer_sid: input.writer_sid || input.sid, at: input.untilAt || nowIso(),
    };
    if (input.counter_round !== undefined) row.counter_round = input.counter_round;
    Object.assign(row, reviewFacts(input));
    fs.appendFileSync(f.record, (cur.torn ? "\n" : "") + JSON.stringify(row) + "\n");
    return row;
  });
}

// nextRound({sid, format, stateSid}) -> {round, reentry, capRounds}: the round the next review of
// format runs as, counted in the record of the current reentry's window; capRounds leaves out the
// extra-delta rounds (#2929 Step 7).
function nextRound({ sid, format, stateSid }) {
  files(sid, format);
  const rr = readReentryOrRefuse(stateSid || sid, format);
  let rows;
  try {
    rows = readRows(sid, format, { strict: true }).parsed;
  } catch (e) {
    throw new StoreError(4, `the review record cannot be read (${e.message})`);
  }
  const done = rounds.roundsInReentry(rows, rr.reentry, rr.openAt);
  const maxRound = done.reduce((m, r) => (Number.isInteger(r.round) ? Math.max(m, r.round) : m), 0);
  return { round: Math.max(done.length, maxRound) + 1, reentry: rr.reentry, capRounds: done.filter((r) => !rounds.isExtraDelta(r)).length };
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

// discardLegacy(f) — delete a pending / discarded file of the retired CC-fallback route (#2478).
// Its round was never counted, so counter and rows stay untouched; an undeletable one is a HALT.
function discardLegacy(f) {
  for (const p of f.legacy) {
    if (!exists(p)) continue;
    try {
      fs.rmSync(p, { force: true });
    } catch (e) {
      throw new StoreError(4, `a legacy CC-fallback pending cannot be deleted (${p}): ${e.message}`);
    }
    process.stderr.write(`review-rounds: discarded a legacy CC-fallback pending (${p}); its round was never counted — re-run the review\n`);
  }
}

const listInflight = (f) => fs.readdirSync(f.dir).map((n) => f.inflightRe.exec(n)).filter(Boolean)
  .map((m) => ({ runId: m[1], path: path.join(f.dir, m[0]) }));

function readUnrecorded(f) {
  let text;
  try { text = fs.readFileSync(f.unrecorded, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
}

// parkedRows(sid, format) -> the parked inputs the next preflight replays, in row form (at = confirmed_at). A
// reader that runs before a preflight counts them as rows. Throws on an unreadable file.
function parkedRows(sid, format) {
  return readUnrecorded(files(sid, format)).map((u) => Object.assign({}, u, {
    round: u.round === undefined ? u.counter_round : u.round, reentry: Number.isInteger(u.reentry) ? u.reentry : 0, at: u.confirmed_at,
  }));
}

function acceptGap({ sid, format, reason }) {
  const f = files(sid, format, { forWrite: true });
  const at = nowIso();
  const lines = readUnrecorded(f).map((entry) => ({ kind: "unrecorded", entry }));
  const infl = listInflight(f);
  for (const i of infl) {
    let entry;
    try { entry = readJson(i.path); } catch { entry = { run_id: i.runId }; }
    lines.push({ kind: "inflight", entry });
  }
  if (lines.length) {
    fs.appendFileSync(f.gapAccepted, lines.map((l) => JSON.stringify(Object.assign(l, { reason, accepted_at: at, accepted_by: sid }))).join("\n") + "\n");
  }
  fs.rmSync(f.unrecorded, { force: true });
  for (const i of infl) fs.rmSync(i.path, { force: true });
  return lines.length;
}

// The store cannot tell whether the lost round recorded a reviewed version (#2929), so the text is conditional.
const GAP_EXIT = (sid, format) => `fix the cause and re-run, or (with the user's approval) node "<agents root>/bin/review-rounds" accept-gap --session ${sid} --format ${format} --reason "<text>"; if the dropped round had recorded its reviewed version, the next review then exits 11 (BASELINE_FAILED) until a downstream reset (re-run /workflow-init)`;

// refuseHeld(sid, format) — #3143 S8: a step at the reentry limit runs no review round until the user
// approves it (code 1). A missing state holds nothing; an unreadable one is refused like appendRow's.
function refuseHeld(sid, format) {
  const R = require(path.join(HOOKS, "workflow-state", "reentry"));
  const step = R.stepOfFormat(format);
  if (!step || readReentryOrRefuse(sid, format).state !== "present") return;
  const st = require(path.join(HOOKS, "workflow-state", "state-io")).readState(sid);
  if (st && Array.isArray(st.events) && R.isReentryHeld(st.events, step)) {
    let guidance;
    try {
      guidance = require("./held-guidance").heldGuidance({ sid, step, view: st, repo: process.cwd() });
    } catch {
      guidance = R.acceptSentinelHint("reentry-approval", step, { overLimit: true });
    }
    throw new StoreError(1, `REASON=reentry-limit: ${step} reached the reentry limit; no review round runs before an exit below.\n${guidance}`);
  }
}

// preflight — D2a steps 1-5; returns the run_id of this run.
function preflight({ sid, format }) {
  refuseHeld(sid, format);
  const f = files(sid, format, { forWrite: true });
  // fstat as well: Windows opens a directory for append without an error.
  try {
    const fd = fs.openSync(f.record, "a");
    try {
      if (!fs.fstatSync(fd).isFile()) throw new Error("not a regular file");
    } finally { fs.closeSync(fd); }
  } catch (e) {
    throw new StoreError(4, `the review record cannot be opened for append (${f.record}): ${e.message}`);
  }
  const parked = readUnrecorded(f);
  for (let i = 0; i < parked.length; i++) {
    const u = parked[i];
    const known = readRows(sid, format).parsed.some((r) => r && u.run_id && r.run_id === u.run_id);
    if (known) continue;
    try {
      appendRow(Object.assign({}, u, {
        sid, round: u.round === undefined ? u.counter_round : u.round, counter_round: undefined, untilSeq: u.event_seq, untilAt: u.confirmed_at,
      }));
    } catch (e) {
      writeJsonLines(f.unrecorded, parked.slice(i));
      throw new StoreError(4, `a parked review record row cannot be replayed (${e.message}); ${GAP_EXIT(sid, format)}`);
    }
  }
  fs.rmSync(f.unrecorded, { force: true });
  // Under the lock: the round number comes from the record, so a concurrent run must see this inflight.
  return withLock(f.lock, () => {
    const runIds = new Set(readRows(sid, format).parsed.map((r) => r && r.run_id).filter(Boolean));
    for (const i of listInflight(f)) {
      if (runIds.has(i.runId)) { fs.rmSync(i.path, { force: true }); continue; }
      throw new StoreError(4, `run ${i.runId} may have committed a round that the review record does not hold (${i.path}); ${GAP_EXIT(sid, format)}`);
    }
    discardLegacy(f);
    const runId = crypto.randomBytes(8).toString("hex");
    fs.writeFileSync(f.inflight(runId), JSON.stringify({ run_id: runId, writer_sid: sid, at: nowIso() }) + "\n", { flag: "wx" });
    return runId;
  });
}

function writeJsonLines(p, list) {
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, list.map((x) => JSON.stringify(x)).join("\n") + "\n");
  fs.renameSync(tmp, p);
}

function closeInflight({ sid, format, runId }) {
  if (!/^[0-9a-f]+$/.test(runId || "")) return;
  fs.rmSync(files(sid, format).inflight(runId), { force: true });
}

// appendFromWrapper — a committed wrapper round: the row, else the parked input (code 5), else 4.
// noPark (a CC-fallback round, #2478): a failed append parks nothing and is 4, since the loop undoes
// the round. The inflight is closed after the write; a close failure after a landed row only warns.
function appendFromWrapper(input) {
  const confirmedAt = nowIso();
  const full = Object.assign({ writer_sid: input.sid, state_sid: input.sid, untilSeq: null, untilAt: confirmedAt }, input);
  delete full.noPark;
  const close = () => closeInflight({ sid: input.sid, format: input.format, runId: input.run_id });
  let row;
  try {
    row = appendRow(full);
  } catch (e) {
    if (e instanceof StoreError && e.code === 1) {
      try { close(); } catch { /* the leftover inflight halts the next preflight; accept-gap is its exit */ }
      throw e;
    }
    if (input.noPark) {
      try { close(); } catch { /* preflight halts on the leftover inflight; accept-gap is its exit */ }
      throw new StoreError(4, `the review record append failed (${e.message}); the row is not parked (--no-park)`);
    }
    const rr = readReentry(full.state_sid, input.format);
    const parked = {
      format: input.format, round: input.round, exit: input.exit, verdict: input.verdict,
      source: input.source, run_id: input.run_id || null, fingerprint: input.fingerprint || null,
      state_sid: full.state_sid, event_seq: rr.headSeq, confirmed_at: confirmedAt, writer_sid: full.writer_sid,
      ...(input.scope === undefined ? {} : { scope: input.scope }), ...reviewFacts(input),
    };
    // An unreadable park-time state pins nothing: the replay falls back to the then-current reentry.
    if (rr.state !== "unreadable") Object.assign(parked, { reentry: rr.reentry, reentry_cause: rr.reentry ? rr.cause : "" });
    try {
      fs.appendFileSync(files(input.sid, input.format).unrecorded, JSON.stringify(parked) + "\n");
    } catch (e2) {
      throw new StoreError(4, `the review record append failed (${e.message}) and the row could not be parked (${e2.message})`);
    }
    try { close(); } catch { /* the parked row carries the run_id; preflight skips a known one */ }
    throw new StoreError(5, `the review record append failed (${e.message}); the row is parked in ${files(input.sid, input.format).unrecorded}`);
  }
  try {
    close();
  } catch (e) {
    process.stderr.write(`review-rounds: the row is recorded but the inflight of run ${input.run_id} could not be closed (${e.message})\n`);
  }
  return row;
}

module.exports = {
  StoreError, files, readRows, parkedRows, hasRun, appendRow, appendFromWrapper, acceptGap, preflight, closeInflight, nextRound,
};

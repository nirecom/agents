"use strict";
// The PM hand-over across a /clear (#3056 p3). SessionStart (source "clear") arms a pending marker and the clear
// epoch; the first later UserPromptSubmit (title.js) reads the old sid from the transcript's derived-from row and
// inherits its PM under the PM lock, then moves the WIP holders and the pending PM destinations. UPS only (S1-6):
// the duties of the inherit then go out as part 0 plus the slots' parts of that same event.
// The PM record itself is written by inherit() only. Every step is fail-open: a failure never blocks the event.
//   arm(sid) -> whether the marker was written.
//   maybeRun(input, deps?) -> {context, notice?} for the hook output (notice: the old sid's stale name, S4), or undefined (always undefined off UserPromptSubmit).

const fs = require("fs");
const crypto = require("crypto");
const { sidecarPath, readSidecar, writeSidecar } = require("../lib/control-sidecar");
const { SESSION_ID_VALID_RE } = require("../workflow-state/state-io/core");

const PENDING = "pm-clear-handover.json";
const CURSOR = "pm-handover.json";
// The clear epoch {id, at} (S1-5): written once by the first arm and never rewritten; the slots key their gate on it.
const EPOCH = "pm-clear-epoch.json";
const HANDOVER_RESERVE_MS = 1500;

const isSid = (v) => typeof v === "string" && SESSION_ID_VALID_RE.test(v);
const rawOf = (sid) => { try { return require("../workflow-state/state-io").readRawState(sid); } catch (_) { return null; } };

function arm(sid) {
  if (!isSid(sid)) return false;
  if (!readSidecar(sid, EPOCH)) writeSidecar(sid, EPOCH, { id: crypto.randomUUID(), at: new Date().toISOString() });
  return writeSidecar(sid, PENDING, { pending: true, armed_at: new Date().toISOString() });
}

function drop(sid) {
  try { const p = sidecarPath(sid, PENDING); if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch (_) { /* fail-open */ }
}

const noteText = () => "[pm-session] this session began with /clear, but the session it came from cannot be read from the transcript yet. If that session was a PM session, type `/resume-session --from <previous session id>` to carry the PM over.";

// originOf(sid, input, marker) -> {old} | {wait, context?} | {stop}: the old sid, or why there is none yet.
function originOf(sid, input, marker) {
  const S = require("./schema");
  if (S.hasPmMark(rawOf(sid))) return { stop: "new sid is a PM" };
  const scan = require("./scan");
  if (scan.listActivePms(scan.listPmFiles()).length === 0) return { stop: "no active PM" };
  const { toWindowsPath } = require("../lib/branch-diff");
  const tp = input && typeof input.transcript_path === "string" && input.transcript_path ? toWindowsPath(input.transcript_path) : null;
  const r = tp ? require("../workflow-state/inheritance/lineage").readClearOrigin(tp, sid) : { origin: null, readable: false };
  if (r.origin) return { old: r.origin };
  if (marker.noted) return { wait: true };
  writeSidecar(sid, PENDING, Object.assign({}, marker, { noted: true }));
  return { wait: true, context: noteText() };
}

// stopOf(old) -> the reason the old sid hands nothing over, or null.
function stopOf(old) {
  const S = require("./schema");
  const st = rawOf(old);
  if (!S.isActivePm(st)) return "old sid is no PM";
  if (st.pm.successor_session_id) return "old sid already handed over";
  return null;
}

// handover(sid, old, input, deadline) — the WIP holders and the pending destinations.
function handover(sid, old, input, deadline) {
  try {
    const { retargetWipHolders } = require("../../bin/lib/resume-session/wip-holder-retarget");
    const cwd = input && typeof input.cwd === "string" && input.cwd ? input.cwd : null;
    require("../lib/pm-handover").transfer({ upstreamSid: old, downstreamSid: sid, cwd, mode: "hook", deadline, retargetWip: retargetWipHolders });
  } catch (_) { /* fail-open: the PM role is already inherited */ }
}

// inheritFrom(sid, old, input, deps, budget) -> the inherit result, null when refused, or undefined when the lock is busy.
function inheritFrom(sid, old, input, deps, budget) {
  const { withPmLock, PmLockBusy, PM_LOCK_WAIT_MS } = require("./pm-lock");
  const C = require("./writer-common");
  const now = deps && typeof deps.now === "function" ? deps.now() : Date.now();
  try {
    const r = withPmLock(() => require("./inherit").inherit(sid, `--from ${old}`, now, input, deps, { via: "clear" }), { waitMs: Math.min(PM_LOCK_WAIT_MS, budget.left()) });
    return r || null;
  } catch (e) {
    if (e instanceof PmLockBusy) return undefined;
    if (e instanceof C.Refusal) return null;
    throw e;
  }
}

function run(sid, input, deps) {
  const budget = require("./budget").budgetOf(deps);
  const d = Object.assign({}, deps, { budget });
  const deadline = budget.limited ? budget.hookDeadlineAt - HANDOVER_RESERVE_MS : undefined;
  if (readSidecar(sid, CURSOR)) require("../lib/pm-handover").continuePending(sid, { deadline });
  const marker = readSidecar(sid, PENDING);
  if (!marker || !marker.pending) return undefined;
  const o = originOf(sid, input, marker);
  if (o.stop) { drop(sid); return undefined; }
  if (o.wait) return o.context ? { context: o.context } : undefined;
  if (stopOf(o.old)) { drop(sid); return undefined; }
  const r = inheritFrom(sid, o.old, input, d, budget);
  if (r === undefined) return undefined;
  drop(sid);
  if (!r) return undefined;
  // On the caller's deps (d is a copy): title.run then takes the custom-title copied over for no user name (#3283).
  if (deps && typeof deps === "object") deps.clearInherited = true;
  handover(sid, o.old, input, deadline);
  const W = require("./writer-output");
  const out = W.withDuties(sid, W.withInbox(sid, { context: r.context, delivery: r.delivery }, "resume-session", input, d), input, d);
  return { context: out.context, notice: require("./stale-name-notice").noticeFor({ oldSid: o.old }) };
}

function maybeRun(input, deps) {
  try {
    const sid = input && input.session_id;
    if (!isSid(sid)) return undefined;
    if (input.hook_event_name === "PostToolUse") return undefined;
    return run(sid, input, deps);
  } catch (_) {
    return undefined;
  }
}

module.exports = { PENDING, EPOCH, arm, maybeRun };

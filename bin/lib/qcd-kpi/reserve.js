"use strict";
// bin/qcd-kpi reserve-fixer / release-fixer (#3228 decision 1): PML2 reserves one QCD fixer session of the host
// before it orders a fix, and releases it when the order is withdrawn. Exit 0 granted / released, 3 a write failed,
// 4 refused (REASON=not-pm | unknown | no-capacity | busy | running | starting; running: a live session already claimed
// the issue's reservation or works on the issue; starting: a launched session for the issue has not initialized yet,
// #3380). Store and lock: hooks/lib/session-reservations.js.

const { loadDefaultEnv } = require("../../../hooks/lib/load-env");
const { resolveSessionId } = require("../../../hooks/workflow-state/session-id");
const { readRawState } = require("../../../hooks/workflow-state/state-io");
const { isActivePm } = require("../../../hooks/pm-session/schema");
const { takeCensusDetail } = require("../../../hooks/lib/session-census");
const S = require("../../../hooks/lib/session-reservations");

const RESERVE_CENSUS_BUDGET_MS = 5000;
const ISSUE_RE = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9]\d*)$/;

// parseIssue(text) -> {repo, number} | null.
function parseIssue(text) {
  const m = ISSUE_RE.exec(String(text || ""));
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}

function isCallerPm() {
  try {
    const sid = resolveSessionId();
    const raw = sid ? readRawState(sid) : null;
    return !!raw && isActivePm(raw);
  } catch {
    return false;
  }
}

// adviceFor(r, issue) -> the next step for a refusal r of hooks/lib/session-reservations.js.
function adviceFor(r, issue) {
  if (r.reason === "starting") {
    const session = r.attachId || "<id shown by `claude agents`>";
    return `a session launched for ${issue} has not initialized yet (reservation ${r.recordId}); continue it: claude attach ${session}, or end it: claude stop ${session}`;
  }
  if (r.sessionId) {
    return r.reason === "running" ? `live session ${r.sessionId} already works on ${issue}`
      : `cannot tell whether live session ${r.sessionId} works on ${issue}; check it with \`claude agents\``;
  }
  if (r.reason === "running") return `a QCD fixer session already runs for ${issue}; to withdraw that fix: bin/qcd-kpi release-fixer --issue ${issue}`;
  const fixer = r.records.find((x) => x.purpose === S.PURPOSE_QCD_FIXER);
  return `free one whose fix is no longer wanted: bin/qcd-kpi release-fixer --issue ${fixer ? fixer.issue : issue}`;
}

// refuse(io, reason) or, with a refusal r and its command, the same plus the reservations and the next step on stderr.
function refuse(io, reason, r, command, issue) {
  io.out(`REASON=${reason}`);
  if (r) {
    io.err(`qcd-kpi: ${command} refused (${reason}); valid reservations: ${r.records.length}`);
    for (const x of r.records) io.err(`  ${x.issue} reserved_at=${x.reserved_at} expires_at=${x.expires_at} claimed_by=${x.claimed_by || "-"}`);
    io.err(`  ${adviceFor(r, issue)}`);
  }
  return 4;
}

const writeFailed = (io, e) => { io.err(`qcd-kpi: reservations write failed: ${(e && e.message) || e}`); return 3; };

const censusAt = (nowMs) => () => takeCensusDetail({ budgetMs: RESERVE_CENSUS_BUDGET_MS, atMs: nowMs });

// reserveFixer({ref, now?}, io) / releaseFixer({ref}, io) -> exit code; ref is parseIssue's {repo, number}.
function reserveFixer(opts, io) {
  const ref = opts.ref;
  try { loadDefaultEnv(); } catch { /* fail-open: the defaults stand */ }
  if (!isCallerPm()) return refuse(io, "not-pm");
  const nowMs = opts.now !== undefined ? Date.parse(opts.now) : Date.now();
  const issue = `${ref.repo}#${ref.number}`;
  let r;
  try {
    r = S.reserve({ issue: ref, holder: resolveSessionId(), nowMs, census: censusAt(nowMs) });
  } catch (e) {
    if (e && e.code === "ELOCKWAIT") return refuse(io, "busy");
    if (e && e.code === "EINVALID") return refuse(io, "unknown", { reason: "unknown", records: [] }, "reserve-fixer", issue);
    return writeFailed(io, e);
  }
  if (r.status === "refused") return refuse(io, r.reason, r, "reserve-fixer", issue);
  io.out(r.status === "already" ? `RESERVED=${r.id} ALREADY=1` : `RESERVED=${r.id} QCD_MAX_FIXER_SESSIONS=${r.value}`);
  return 0;
}

function releaseFixer(opts, io) {
  const nowMs = Date.now();
  try {
    const r = S.release(opts.ref, { nowMs, census: censusAt(nowMs) });
    if (r.status === "refused") return refuse(io, r.reason, r, "release-fixer", `${opts.ref.repo}#${opts.ref.number}`);
    io.out(`RELEASED=${r.count}`);
    return 0;
  } catch (e) {
    if (e && e.code === "ELOCKWAIT") return refuse(io, "busy");
    if (e && e.code === "EINVALID") return refuse(io, "unknown");
    return writeFailed(io, e);
  }
}

module.exports = { reserveFixer, releaseFixer, parseIssue };

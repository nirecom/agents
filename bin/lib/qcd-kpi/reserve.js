"use strict";
// bin/qcd-kpi reserve-fixer / release-fixer (#3228 decision 1): PML2 reserves one QCD fixer session of the host
// before it orders a fix, and releases it when the order is withdrawn. Exit 0 granted / released, 3 a write failed,
// 4 refused (REASON=not-pm | unknown | no-capacity | busy | running; running: a live session already claimed the
// issue's reservation). Store and lock: hooks/lib/session-reservations.js.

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

function refuse(io, reason, records, issue) {
  io.out(`REASON=${reason}`);
  if (records) {
    io.err(`qcd-kpi: reserve-fixer refused (${reason}); valid reservations: ${records.length}`);
    for (const r of records) io.err(`  ${r.issue} reserved_at=${r.reserved_at} expires_at=${r.expires_at} claimed_by=${r.claimed_by || "-"}`);
    if (reason === "running") {
      io.err(`  a QCD fixer session already runs for ${issue}; to withdraw that fix: bin/qcd-kpi release-fixer --issue ${issue}`);
    } else {
      io.err(`  free one whose fix is no longer wanted: bin/qcd-kpi release-fixer --issue ${(records[0] && records[0].issue) || issue}`);
    }
  }
  return 4;
}

const writeFailed = (io, e) => { io.err(`qcd-kpi: reservations write failed: ${(e && e.message) || e}`); return 3; };

// reserveFixer({ref, now?}, io) / releaseFixer({ref}, io) -> exit code; ref is parseIssue's {repo, number}.
function reserveFixer(opts, io) {
  const ref = opts.ref;
  try { loadDefaultEnv(); } catch { /* fail-open: the defaults stand */ }
  if (!isCallerPm()) return refuse(io, "not-pm");
  const nowMs = opts.now !== undefined ? Date.parse(opts.now) : Date.now();
  let r;
  try {
    r = S.reserve({
      issue: ref, holder: resolveSessionId(), nowMs,
      census: () => takeCensusDetail({ budgetMs: RESERVE_CENSUS_BUDGET_MS, atMs: nowMs }),
    });
  } catch (e) {
    if (e && e.code === "ELOCKWAIT") return refuse(io, "busy");
    if (e && e.code === "EINVALID") return refuse(io, "unknown", [], `${ref.repo}#${ref.number}`);
    return writeFailed(io, e);
  }
  if (r.status === "refused") return refuse(io, r.reason, r.records, `${ref.repo}#${ref.number}`);
  io.out(r.status === "already" ? `RESERVED=${r.id} ALREADY=1` : `RESERVED=${r.id} QCD_MAX_FIXER_SESSIONS=${r.value}`);
  return 0;
}

function releaseFixer(opts, io) {
  try {
    io.out(`RELEASED=${S.release(opts.ref)}`);
    return 0;
  } catch (e) {
    if (e && e.code === "ELOCKWAIT") return refuse(io, "busy");
    if (e && e.code === "EINVALID") return refuse(io, "unknown");
    return writeFailed(io, e);
  }
}

module.exports = { reserveFixer, releaseFixer, parseIssue };

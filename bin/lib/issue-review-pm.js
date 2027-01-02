"use strict";
// Which PM reviews an issue filing (#3342). The first rank that has someone wins:
//   1 the PM of an issue the session closes; 2 of another issue the session works on; 3 the PML2 of the repo filed to.
// findReviewPm(sid, {repo, pick, timeoutMs, deps}) -> {dest, rank, pm, pms, reason, record}; dest is
//   "pm" | "ask" (several PMs, or a pick that is none of them) | "none" | "failed" (a lookup did not answer) |
//   "skip" (the session is itself a PM). record names the file under which the user's pick of that rank is kept.

const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "hooks");
const D = require("./pm-destination");
const common = () => require("./pm-notify/common");

const RECORDS = { 1: "pm-destination", 2: "issue-review-pm", 3: null };

function pml2Of(repo) {
  const scan = require(path.join(HOOKS, "pm-session", "scan"));
  const report = scan.listPmFilesReport();
  const pml2 = require(path.join(HOOKS, "pm-session", "pml2")).pml2Of(repo, scan.listActivePms(report.entries));
  return { repo, pml2, unreadable: report.unreadable };
}

const DEFAULTS = {
  roleOf: (sid) => require(path.join(HOOKS, "pm-session", "role")).roleOf(sid),
  pmCandidatesOf: (sid, o) => require(path.join(HOOKS, "lib", "pm-review-writer")).pmCandidatesOf(sid, o),
  ownRefsOf: (sid) => require(path.join(HOOKS, "lib", "session-wait", "list"))
    .ownRefsOf(require(path.join(HOOKS, "workflow-state", "state-io")).readRawState(sid)).map((o) => o.ref),
  closesIssuesOf: (sid) => require(path.join(HOOKS, "workflow-state", "session-facts")).getClosesIssues(sid) || [],
  decidedOwnersOf: (refs, timeoutMs) => common().decidedOwnersOf(refs, timeoutMs),
  pml2Of,
};

// otherRefs(d, sid) -> the issues the session works on but does not close.
function otherRefs(d, sid) {
  const own = d.ownRefsOf(sid);
  if (own.length === 0) return [];
  const { refKey } = require(path.join(HOOKS, "lib", "issue-identity"));
  const home = common().homeRepo();
  const closing = new Set(d.closesIssuesOf(sid).map((r) => refKey(r, home)));
  return own.filter((r) => !closing.has(refKey(r, home)));
}

// ownersLookup(d, sid, timeoutMs) -> the owners of otherRefs in the shape of pmCandidatesOf, each PM once.
function ownersLookup(d, sid, timeoutMs) {
  const refs = otherRefs(d, sid);
  if (refs.length === 0) return { decided: true, cands: [], undecided: [] };
  const batch = d.decidedOwnersOf(refs, timeoutMs);
  if (!batch.ok) return { decided: false, cands: [], undecided: [], reason: batch.reason };
  const byId = new Map();
  const undecided = [];
  for (const a of batch.answers) {
    if (!a.ok && !Array.isArray(a.several)) undecided.push(a);
    for (const pm of a.ok ? [a.owner] : a.several || []) if (pm) byId.set(pm.id, pm);
  }
  return { decided: true, cands: [...byId.values()], undecided, reason: undecided.length > 0 ? undecided[0].reason : "" };
}

function pml2Lookup(d, repo) {
  const r = d.pml2Of(repo);
  const unreadable = Array.isArray(r.unreadable) ? r.unreadable : [];
  return { decided: unreadable.length === 0, cands: r.pml2 ? [r.pml2] : [], undecided: [], reason: "pm-state-unreadable" };
}

// judge(sid, rank, lookup, pick) -> the answer of one rank, by the same table as the PR contact.
function judge(sid, rank, lookup, pick) {
  const o = { record: RECORDS[rank] || undefined };
  const explicit = pick && lookup.cands.length > 1 ? { pm: pick } : null;
  const r = D.decide({ lookup, record: D.readRecord(sid, o), explicit });
  const answer = { dest: r.dest, rank, pm: r.pm, pms: r.pms, reason: r.reason, record: RECORDS[rank] };
  if (r.row === 1) return Object.assign(answer, { dest: "failed", pm: null, reason: lookup.reason || r.reason });
  if (r.write && !D.writeRecord(sid, r.write, o).ok) return Object.assign(answer, { dest: "ask", pm: null, reason: "record-write-failed" });
  return answer;
}

function findReviewPm(sid, { repo, pick, timeoutMs, deps } = {}) {
  const d = Object.assign({}, DEFAULTS, deps);
  const empty = { rank: null, pm: null, pms: [], record: null };
  const failed = (rank, e) => ({ ...empty, dest: "failed", rank, reason: `lookup-error: ${e.message}` });
  try {
    if (["pml1", "pml2"].includes(d.roleOf(sid))) return { ...empty, dest: "skip", reason: "pm-session" };
  } catch (e) { return failed(null, e); }
  const lookups = { 1: () => d.pmCandidatesOf(sid, { timeoutMs }), 2: () => ownersLookup(d, sid, timeoutMs), 3: () => pml2Lookup(d, repo) };
  for (const rank of [1, 2, 3]) {
    let r;
    try { r = judge(sid, rank, lookups[rank](), pick); } catch (e) { return failed(rank, e); }
    if (r.dest !== "none") return r;
  }
  return { ...empty, dest: "none", reason: "no-owner" };
}

module.exports = { findReviewPm };

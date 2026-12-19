"use strict";
// Moves the pending PM destinations of every workflow session from the old PM sids to the new one (#3056 p3).
// Each record is judged by its own content, twice: here to pick it, and again by its writer under the record
// lock. A settled run, a fallback run, a decided round or a record addressed to any sid outside oldSids is
// never rewritten. The scan walks the sessions in sid order and stops at the deadline, returning a cursor.

const fs = require("fs");
const path = require("path");

const W = () => require("../pm-review-writer");
const sup = () => require("../supervisor-state-writer");
const CONTROL_RE = /^([A-Za-z0-9_-]+)\.control$/;

// sessionsAfter(cursor) -> the sids that own a control dir in any state root, sorted, after cursor.
function sessionsAfter(cursor) {
  const { listStateRoots } = require("../../workflow-state/state-io/state-root");
  const sids = new Set();
  for (const root of listStateRoots()) {
    let names;
    try { names = fs.readdirSync(root); } catch (_) { names = []; }
    for (const n of names) {
      const m = CONTROL_RE.exec(n);
      if (m && fs.statSync(path.join(root, n), { throwIfNoEntry: false })?.isDirectory()) sids.add(m[1]);
    }
  }
  return [...sids].sort().filter((s) => s > (cursor || ""));
}

// auditOf(sid, oldSids, newSid) -> "retargeted" | "unchanged" | "failed" | null (no record of the old PM).
function auditOf(sid, oldSids, newSid) {
  const st = sup().readState(sid);
  const audit = st && st.audit;
  if (!audit || typeof audit.audit_run_id !== "string") return null;
  const dest = W().destOfRun(audit.findings, audit.audit_run_id);
  if (!dest || !oldSids.has(dest)) return null;
  if (W().auditRetargetRefusal(audit, audit.audit_run_id, oldSids)) return "unchanged";
  const r = sup().appendPmDestRetarget(sid, audit.audit_run_id, oldSids, newSid);
  if (r.ok) return "retargeted";
  return r.reason === "lock-busy" || r.reason === "write-failed" ? "failed" : "unchanged";
}

const QUIET = new Set(["no-record", "no-request", "not-old-destination"]);

// reviewOf(sid, oldSids, newSid) -> as auditOf, for the open pm-review request of the chain sid begins.
function reviewOf(sid, oldSids, newSid) {
  if (require("../../workflow-state/state-ancestry").resolveFirstSid(sid) !== sid) return null;
  const r = W().retargetReviewRequest(sid, oldSids, newSid);
  if (r.ok) return "retargeted";
  if (QUIET.has(r.reason)) return null;
  return /^record-unreadable/.test(r.reason) ? "failed" : "unchanged";
}

// scan({oldSids, newSid, cursor, deadline}) -> {retargeted, unchanged, failed, cursor}: lists of
// "<kind>:<sid>"; cursor is the last sid done when the deadline cut the walk, else null.
function scan(o) {
  const out = { retargeted: [], unchanged: [], failed: [], cursor: null };
  const sids = sessionsAfter(o.cursor);
  for (let i = 0; i < sids.length; i++) {
    const sid = sids[i];
    if (sid !== o.newSid && !o.oldSids.has(sid)) {
      for (const [kind, fn] of [["audit", auditOf], ["review", reviewOf]]) {
        let res;
        try { res = fn(sid, o.oldSids, o.newSid); } catch (_) { res = "failed"; }
        if (res) out[res].push(`${kind}:${sid}`);
      }
    }
    if (Number.isFinite(o.deadline) && Date.now() > o.deadline && i < sids.length - 1) { out.cursor = sid; break; }
  }
  return out;
}

module.exports = { scan, sessionsAfter };

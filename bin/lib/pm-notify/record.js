"use strict";
// `bin/pm-notify record --point <p> --issue <ref> [--pr <PR>]` (#2942, #2944): keeps a pending notification for the
// PM that owns the issue in the calling session's workflow state; the owner is looked up when it is sent (next).
// An unsent one with the same point, issue, addressee and PR is reused, so a rerun of a point sends once; a merge of
// a known PR is reused after the send too, unless it was dropped. --pr belongs to merge; session-close takes the PR
// and a summary from the completion report of the current round.
// Prints ID=<id> and RESULT=<its result>. In-process callers (the workflow-init phases) use recordFor(sid, point, ref).

const path = require("path");
const C = require("./common");
const { parsePr, samePr } = require("./pr-state");
const { currentPart, totalParts } = require(path.join(C.HOOKS, "workflow-state", "release-parts"));

const POINT_RE = /^[a-z][a-z0-9-]{0,39}$/;
const UNSENT = ["pending", "undelivered"];

// keep(notes, point, issue, sid, extra?) -> the id of the reused or appended notification. A note is the same one
// only when it goes to the same addressee (extra.to_pm_id, or none) and names the same PR (extra.pr, or none).
function keep(notes, point, issue, sid, extra) {
  const x = extra || {};
  const reusable = (n) => (point === "merge" && x.pr ? n.result !== "dropped" : UNSENT.includes(n.result));
  const prMatches = (n) => (x.pr ? samePr(C.prOf(n), x.pr) : !C.prOf(n));
  // A round that cannot be read never takes over the summary of an earlier one.
  const summaryFits = (n) => Boolean(x.summary) || !n.summary;
  const same = notes.find((n) => n && reusable(n) && n.point === point && String(n.issue).toLowerCase() === issue.toLowerCase()
    && C.toOf(n) === (x.to_pm_id || null) && prMatches(n) && summaryFits(n));
  if (same) {
    if (x.reason) C.patchNote(notes, same.id, { reason: x.reason });
    if (x.summary) C.patchNote(notes, same.id, { summary: x.summary });
    return same.id;
  }
  const note = C.newNote(point, issue, sid, x);
  notes.push(note);
  return note.id;
}

// keepFor(notes, point, issue, sid, pmId) -> keep() addressed to the PM whose PM id is pmId.
const keepFor = (notes, point, issue, sid, pmId) => keep(notes, point, issue, sid, { to_pm_id: pmId });

// recordFor(sid, point, ref) -> the id; ref is normalized ({number, repo:"owner/repo"}).
function recordFor(sid, point, ref) {
  const issue = C.issueOf(ref);
  return C.updateNotes(sid, (notes) => keep(notes, point, issue, sid));
}

// sessionIssues(sid) -> the refs a session-level point is about: closes_issues of its intent, else the issues
// whose first owner record names a PM (pm-scan at workflow-init).
function sessionIssues(sid) {
  let refs;
  try { refs = require(path.join(C.HOOKS, "workflow-state", "session-facts")).getClosesIssues(sid); } catch (_) { refs = []; }
  const out = [];
  const { records } = C.readNotes(sid);
  for (const r of refs) { try { out.push(C.W.normalizeRef(r, C.homeRepo())); } catch (_) { /* repo unknown */ } }
  // An issue pm-scan found ownerless needs no notification.
  if (out.length > 0) return out.filter((ref) => C.recordedPmOf(records[C.keyOf(ref)]) !== null);
  for (const [key, v] of Object.entries(records)) {
    const m = /^(.+)#([1-9][0-9]*)$/.exec(key);
    if (m && C.recordedPmOf(v)) out.push({ repo: m[1], number: Number(m[2]) });
  }
  return out;
}

// recordSessionIssues(sid, point): one notification per session issue (set-deliverable-type wf-meta,
// next-step --scope-change-approved). Fail-open: a failure never changes the caller's outcome.
function recordSessionIssues(sid, point) {
  try {
    const refs = sessionIssues(sid);
    if (refs.length > 0) C.updateNotes(sid, (notes) => { for (const ref of refs) keep(notes, point, C.issueOf(ref), sid); });
  } catch (_) { /* fail-open */ }
}

// completionOf(sid) -> {pr?, summary} of the current round, or {} with the reason on stderr: the point is recorded anyway.
function completionOf(sid) {
  let got;
  try { got = require("./completion").currentCompletion(sid); } catch (e) { got = { reason: e.message }; }
  if (!got.reason) return got;
  process.stderr.write(`pm-notify: recorded without a summary: ${got.reason}\n`);
  return {};
}

function record(argv) {
  const o = C.parseFlags(argv, ["point", "issue", "pr"]);
  if (!o.point || !POINT_RE.test(o.point) || !o.issue || (o.pr !== undefined && o.point !== "merge")) {
    C.fail(2, "usage: record --point <point> --issue <ref> [--pr <PR>, with --point merge]", ["REASON=usage"]);
  }
  const pr = o.pr === undefined ? null : parsePr(o.pr);
  const sid = C.sessionOf();
  const issue = C.issueOf(C.refOf(o.issue));
  const extra = o.point === "session-close" ? completionOf(sid) : pr ? { pr } : {};
  const state = o.point === "merge" ? C.io.readState(sid) : null;
  if (totalParts(state) > 0) extra.part = currentPart(state);
  return C.updateNotes(sid, (notes) => {
    const id = keep(notes, o.point, issue, sid, extra);
    return [`ID=${id}`, `RESULT=${notes.find((n) => n && n.id === id).result}`];
  });
}

module.exports = { record, recordFor, recordSessionIssues, sessionIssues, keep, keepFor };

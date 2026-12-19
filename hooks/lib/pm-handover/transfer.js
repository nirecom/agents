"use strict";
// The PM hand-over to a new sid (#3056 p3), in order: (1) the WIP holders (retargetWip, injected by the caller:
// hooks/lib never loads bin), (2) the pending PM destinations, (3) the PM duties. (2) and (3) run only when the
// downstream is the current generation of the PM the upstream belonged to. The duties go out once per PM
// generation: a delivered marker (pmKey + current_since) makes a repeat a no-op.

const fs = require("fs");
const { SESSION_ID_VALID_RE } = require("../../workflow-state/state-io/core");
const { sidecarPath, readSidecar, writeSidecar } = require("../control-sidecar");
const { scan } = require("./destinations");

const MARKER = "pm-duties-delivered.json";
const CURSOR = "pm-handover.json";

const isSid = (v) => typeof v === "string" && SESSION_ID_VALID_RE.test(v);
const S = () => require("../../pm-session/schema");
const A = () => require("../../workflow-state/state-ancestry");
const rawOf = (sid) => { try { return require("../../workflow-state/state-io").readRawState(sid); } catch (_) { return null; } };
const emptyDests = () => ({ retargeted: [], unchanged: [], failed: [] });

// oldSidsOf(up, down) -> the earlier generations of down's PM reachable from up, or null when down is not the
// current generation of the PM up belonged to (then nothing is moved).
function oldSidsOf(up, down) {
  const dst = rawOf(down);
  if (!S().isActivePm(dst) || !require("../../pm-session/scan").isCurrentGeneration(down)) return null;
  const key = S().pmKeyOf(dst.pm);
  if (!key || !new Set(A().stateAncestors(dst).concat(dst.pm.upstream_session_id || [])).has(up)) return null;
  const sameKey = (sid) => { const st = rawOf(sid); return S().hasPmMark(st) && S().pmKeyOf(st.pm) === key; };
  if (!sameKey(up)) return null;
  const ups = rawOf(up);
  const cands = [up, A().resolveFirstSid(up, ups), ups.pm.upstream_session_id].concat(A().stateAncestors(ups), A().stateAncestors(dst));
  return new Set(cands.filter((s) => isSid(s) && s !== down && (s === up || sameKey(s))));
}

function wipOf(a) {
  if (typeof a.retargetWip !== "function") return { skipped: "retargetWip not injected" };
  try {
    return a.retargetWip({ downstreamSid: a.downstreamSid, upstreamSid: a.upstreamSid, cwd: a.cwd });
  } catch (e) {
    return { retargeted: [], unchanged: [], failed: [`error: ${e && e.message}`] };
  }
}

// dutiesOf(sid, mode, cwd) -> {status}: hook mode leaves the delivery to the caller's output (status "caller");
// cli mode queues the whole duties for the reinject drain (status "queued").
function dutiesOf(sid, mode, cwd) {
  const st = rawOf(sid);
  const mark = { pmKey: S().pmKeyOf(st.pm), current_since: st.pm.current_since || null };
  const prev = readSidecar(sid, MARKER);
  if (prev && prev.pmKey === mark.pmKey && prev.current_since === mark.current_since) return { status: "already-delivered" };
  if (mode !== "cli") return { status: "caller", marker: writeSidecar(sid, MARKER, mark) };
  const D = require("../pm-instructions/delivery");
  const p = D.prepare(sid, { timing: "session-start", cwd, pm: true });
  if (p.kind !== "pm") return { status: "failed", note: D.fallbackNote(p.reason) };
  const parts = p.face.renderParts(D.CHUNK_MAX_BYTES);
  const rest = (Array.isArray(parts.rest) ? parts.rest : [parts.rest]).filter((l) => typeof l === "string" && l.trim() !== "");
  const q = D.enqueue(sid, [parts.text].concat(rest.length ? [rest.join("\n")] : []), { mode: "replace", delivered: mark });
  if (!q.ok) return { status: "failed", note: D.fallbackNote(q.reason) };
  writeSidecar(sid, MARKER, mark);
  return { status: "queued" };
}

// saveCursor(sid, up, cursor) -> the unfinished scan kept for the next event, or the kept one dropped.
function saveCursor(sid, up, cursor) {
  if (cursor) { writeSidecar(sid, CURSOR, { upstreamSid: up, cursor }); return; }
  try { const p = sidecarPath(sid, CURSOR); if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch (_) { /* fail-open */ }
}

// transfer({upstreamSid, downstreamSid, cwd, mode:"hook"|"cli", deadline?, cursor?, retargetWip?})
//   -> {wip_holder, pm_destinations:{retargeted, unchanged, failed}, pm_duties, cursor}. A call with a cursor
//   only resumes the destination scan.
function transfer(o) {
  const a = Object.assign({}, o);
  if (!isSid(a.upstreamSid) || !isSid(a.downstreamSid) || a.upstreamSid === a.downstreamSid) {
    return { wip_holder: { skipped: "invalid-sid" }, pm_destinations: emptyDests(), pm_duties: { status: "refused" }, cursor: null };
  }
  if (typeof a.cwd === "string") a.cwd = require("../branch-diff").toWindowsPath(a.cwd);
  const resume = typeof a.cursor === "string" && a.cursor !== "";
  const wip = resume ? { skipped: "resumed scan" } : wipOf(a);
  const oldSids = oldSidsOf(a.upstreamSid, a.downstreamSid);
  if (!oldSids) return { wip_holder: wip, pm_destinations: emptyDests(), pm_duties: { status: "not-pm-handover" }, cursor: null };
  const d = scan({ oldSids, newSid: a.downstreamSid, cursor: resume ? a.cursor : "", deadline: a.deadline });
  saveCursor(a.downstreamSid, a.upstreamSid, d.cursor);
  let duties = { status: "resumed" };
  if (!resume) { try { duties = dutiesOf(a.downstreamSid, a.mode, a.cwd); } catch (e) { duties = { status: "failed", note: e && e.message }; } }
  return { wip_holder: wip, pm_destinations: { retargeted: d.retargeted, unchanged: d.unchanged, failed: d.failed }, pm_duties: duties, cursor: d.cursor };
}

// continuePending(sid, {deadline}) -> the resumed scan of an earlier cut hand-over, or null when none waits.
function continuePending(sid, opts) {
  const c = isSid(sid) ? readSidecar(sid, CURSOR) : null;
  if (!c || !isSid(c.upstreamSid) || typeof c.cursor !== "string" || c.cursor === "") return null;
  return transfer({ upstreamSid: c.upstreamSid, downstreamSid: sid, mode: "hook", cursor: c.cursor, deadline: (opts || {}).deadline });
}

module.exports = { MARKER, CURSOR, transfer, continuePending, oldSidsOf };

"use strict";
// The kind "name" branch of find-peer over the staged resolver (#3056 p3 S7; hooks/lib/peer-address.js).
// staged({sid, role, kind, entries, sessions, failed, probeWait, caller, agentsFile, now, records?}) -> {code, stdout}:
//   a destination: DESTINATION / DESTINATION_STAGE (+ MATCHED_BY, + NEXT_ON_SEND_FAILURE at stage 0), exit 0;
//   probes: PROBE_TO_<i> / PROBE_TEXT_<i> / NEXT, the caller's pending probes recorded, exit 3;
//   a stop: REASON / HINT / STOP_REASON (+ SUPERSEDED_BY on superseded) / USER_NOTICE, exit 5 (not-in-list) or 6 (any other).
// No caller session means no pending record to keep, so no probe is sent (probes would pile up): the stop stands.

const path = require("path");
const PA = require(path.join(__dirname, "..", "..", "hooks", "lib", "peer-address"));

// The retry names this script's own checkout, so a pasted command runs the same code.
const FIND_PEER = path.resolve(__dirname, "..", "find-peer").replace(/\\/g, "/");

const STOP_CODE = { "not-in-list": 5 };
const kvLines = (pairs) => pairs.filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}=${v}\n`).join("");

function retryCommand(o) {
  const failed = [...new Set([...o.failed, 0])].sort().join(",");
  return `node "${FIND_PEER}" --session ${o.sid} --agents-file "${o.agentsFile}" --failed ${failed}`;
}

function stopOut(o, reason, hint, r) {
  const by = reason === "superseded" && r ? r.supersededBy : undefined;
  const notice = by
    ? `find-peer stopped: session ${o.sid} has ended (session ${by} recorded the same address at ${r.at}); nothing was sent.`
    : `find-peer stopped: no single destination for session ${o.sid} (${reason}); nothing was sent.`;
  return { code: STOP_CODE[reason] || 6, stdout: kvLines([["REASON", reason], ["HINT", hint], ["STOP_REASON", reason], ["SUPERSEDED_BY", by], ["USER_NOTICE", notice]]) };
}

function probeOut(o, candidates) {
  const keep = PA.probe.readPending(o.caller).filter((p) => Date.parse(p.expires) > o.now && !candidates.some((c) => c.dest === p.dest));
  if (!PA.probe.writePending(o.caller, keep.concat(candidates))) return stopOut(o, "probe-record-failed", "the pending probe record cannot be written; nothing was sent.");
  const rows = candidates.flatMap((c, i) => [[`PROBE_TO_${i}`, c.dest], [`PROBE_TEXT_${i}`, PA.probe.textFor(c.nonce)]]);
  const next = "SendMessage each PROBE_TEXT_<i> to its PROBE_TO_<i> as the whole message, with no [peer-msg v1] header and no other text, run ListAgents again, then re-run this find-peer command with --probe-wait";
  return { code: 3, stdout: kvLines([["ROLE", o.role], ["SESSION_ID", o.sid], ["PROBE_COUNT", candidates.length], ...rows, ["NEXT", next]]) };
}

function staged(o) {
  const canProbe = Boolean(o.caller) && o.caller !== o.sid;
  const records = o.records || PA.readRecords(o.sid, canProbe ? o.caller : null);
  const r = PA.resolve({ sid: o.sid, listing: o.entries, failed: o.failed, now: o.now, records, sessions: o.sessions, policy: canProbe ? undefined : { PROBE_ENABLED: false } });
  if (r.stop) return stopOut(o, r.stop, r.hint, r);
  if (r.probe) {
    if (o.probeWait) return stopOut(o, "probe-unanswered", "no probed session has answered yet; nothing was sent.");
    return probeOut(o, r.probe.candidates);
  }
  return {
    code: 0,
    stdout: kvLines([
      ["ROLE", o.role], ["SESSION_ID", o.sid], ["DESTINATION", r.destination], ["DESTINATION_KIND", o.kind],
      ["MATCHED_BY", r.matchedBy], ["DESTINATION_STAGE", r.stage], ["NEXT_ON_SEND_FAILURE", r.nextOnSendFailure ? retryCommand(o) : undefined],
    ]),
  };
}

module.exports = { staged };

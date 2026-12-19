"use strict";
// peer-msg header [--agents-file <path>] [--role pm] [--request <kind>:<id>] — the [peer-msg v1] header line
// from find-peer --session self. --request also records the msg-id (request-record.js) and prints
// ACK_COMMAND= after the header line; a record failure exits 1 with REASON=request-record-failed, no header.

const crypto = require("crypto");
const path = require("path");
const C = require("./common");
const R = require("./request-record");

// ownPmIssues() -> {issues:"#A,#B"} from the current generation of the caller's PM id, else its own PM state
// (#2942 S11), or {code} after a refusal.
function ownPmIssues() {
  const S = require(path.join(C.HOOKS, "pm-session", "schema"));
  const sid = require(path.join(C.HOOKS, "workflow-state")).resolveSessionId();
  let st;
  try { st = C.SID_RE.test(String(sid)) ? require(path.join(C.HOOKS, "workflow-state", "state-io")).readRawState(sid) : null; } catch { st = null; }
  if (!S.hasPmMark(st)) return { code: C.refuse(["REASON=no-pm-state"], "--role pm needs this session's own PM state; run it from the PM session") };
  const scan = require(path.join(C.HOOKS, "pm-session", "scan"));
  // The PM id's current generation owns the announced list; an older generation's copy is stale.
  // A rename keeps the id, so the current generation is found by id with no rename refusal.
  const key = S.pmKeyOf(st.pm);
  const g = key ? scan.currentGenerations(scan.listPmFiles()).get(key) || null : null;
  const pm = g ? g.pm : st.pm;
  const issues = (Array.isArray(pm.issues) ? pm.issues : []).map(S.refLabel).join(",");
  if (!C.PM.PM_ISSUES_RE.test(issues)) return { code: C.refuse(["REASON=no-pm-issues"], `the PM ${S.nameOf(pm)} has no assigned issue to name in pm-issues`) };
  return { issues };
}

// buildHeader({agentsFile, pmIssues}) -> {code:0, line, msgId, fromSession} | {code, stdout, reason}.
// No destination (find-peer 8) or the own session missing from the list (5) falls back to reply-to=from
// only while from-replies are verified (destination-policy FROM_REPLY_VERIFIED).
function buildHeader(o) {
  const findPeer = require(path.join(__dirname, "..", "find-peer.d", "main"));
  const args = ["--session", "self"];
  if (o.agentsFile !== undefined) args.push("--agents-file", o.agentsFile);
  const r = findPeer.run(args);
  const kv = C.kvOf(r.stdout);
  let replyTo = kv.DESTINATION;
  // Stage 0 (#3056 p3) names this session's own uds: address, not a listed name.
  let replyKind = kv.DESTINATION_STAGE === "0" ? "address" : kv.DESTINATION_KIND;
  const fromVerified = require(path.join(__dirname, "..", "find-peer.d", "destination-policy")).FROM_REPLY_VERIFIED === true;
  if ((r.code === 8 || r.code === 5) && fromVerified) {
    replyTo = "from";
    replyKind = "from";
  } else if (r.code !== 0) {
    return { code: r.code, stdout: r.stdout, reason: kv.REASON || "find-peer-failed" };
  }
  // kv.SESSION_ID is unset on the from path; the self id is resolved the same way find-peer does.
  const fromSession = kv.SESSION_ID || C.selfSid();
  if (!C.SID_RE.test(String(fromSession))) return { code: 2, stdout: "REASON=usage\n", reason: "no-session" };
  const h = { fromSession, msgId: crypto.randomUUID(), replyTo, replyKind };
  if (o.pmIssues) Object.assign(h, { role: "pm", pmIssues: o.pmIssues });
  return { code: 0, line: C.PM.formatHeader(h), msgId: h.msgId, fromSession };
}

function header(argv) {
  const o = C.flags(argv, ["--agents-file", "--role", "--request"]);
  if (typeof o === "string") return C.usage(o);
  if (o["--role"] !== undefined && o["--role"] !== "pm") return C.usage("--role must be pm");
  const key = o["--request"];
  if (key !== undefined && !R.KEY_RE.test(key)) return C.usage("--request must be pre-pr|plan-review|pr-review:<id> (id: [A-Za-z0-9._#-]{1,80})");
  const own = o["--role"] ? ownPmIssues() : null;
  if (own && own.code !== undefined) return own.code;
  const b = buildHeader({ agentsFile: o["--agents-file"], pmIssues: own && own.issues });
  if (b.code !== 0) {
    if (b.code === 2 && b.reason === "no-session") return C.usage("this session id cannot be resolved");
    process.stdout.write(b.stdout);
    return b.code;
  }
  if (key === undefined) {
    process.stdout.write(`${b.line}\n`);
    return 0;
  }
  try {
    R.appendMsgId(b.fromSession, key, b.msgId);
  } catch (e) {
    return C.refuse(["REASON=request-record-failed"], `the request record cannot be written: ${e.message}`);
  }
  process.stdout.write(`${b.line}\nACK_COMMAND=${R.ackCommand(b.msgId, R.kindOf(key))}\n`);
  return 0;
}

module.exports = { header, buildHeader };

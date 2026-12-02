"use strict";
// peer-msg resend-decision --request <kind>:<id> --msg-id <uuid> --expect-session <uuid> --ack-file <path>
//   [--agents-file <path>] -> DECISION=ok|resend|ask, REASON=, REPLY=<classifyReply reason>; a resend adds
// HEADER= / MSG_ID= / ACK_COMMAND= (and NOTICE= for a format reason). This file owns the Resend decision
// table (#3171); docs/architecture/cross-session-messaging/ack-resend.md describes it and points here.
// Exit 0 on every decision, 2 on a usage error, 1 (DECISION=ask) when the state cannot be read or written.

const C = require("./common");
const R = require("./request-record");
const { verdictOf } = require("./verdict-source");
const { buildHeader } = require("./header");

const FORMAT_REASONS = ["session-self", "key-variant", "own-format", "free-text"];
const NOTICE = "The previous reply was not accepted because of its format (REPLY above). Answer this message with the output "
  + "of ACK_COMMAND as is; write any objection or condition again, starting on the line after the ack line.";

// decide({kind, reply:{reason, cls}, resent, verdict()}) -> {decision, reason}: the table rows 1-20.
// Order: conflict; for a review kind the verdict first (unknown -> ask), then heading-mismatch; then the reply class.
function decide(o) {
  const { reason, cls } = o.reply;
  const resendOr = (r) => (o.resent ? { decision: "ask", reason: "resend-cap" } : { decision: "resend", reason: r });
  if (cls === "conflict") return { decision: "ask", reason };
  if (o.kind === "pre-pr") {
    if (reason === "heading-mismatch") return resendOr(reason);
    if (cls === "match") return { decision: "ok", reason: "match" };
    if (cls === "none") return { decision: "ask", reason: "no-reply" };
    return resendOr(reason);
  }
  const verdict = o.verdict();
  if (verdict === "unknown") return { decision: "ask", reason: "verdict-unknown" };
  if (reason === "heading-mismatch") return resendOr(reason);
  if (cls === "match") return verdict === "present" ? { decision: "ok", reason: "match" } : resendOr("verdict-missing");
  return verdict === "present" ? { decision: "ok", reason: "verdict-recorded" } : resendOr(reason);
}

function print(fields) {
  process.stdout.write(`${Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join("\n")}\n`);
}

function resendDecision(argv) {
  const o = C.flags(argv, ["--request", "--msg-id", "--expect-session", "--ack-file", "--agents-file"]);
  if (typeof o === "string") return C.usage(o);
  const key = o["--request"];
  if (!R.KEY_RE.test(key || "")) return C.usage("--request must be pre-pr|plan-review|pr-review:<id>");
  if (!C.MSG_ID_RE.test(o["--msg-id"] || "")) return C.usage("--msg-id must be a UUID");
  if (!C.MSG_ID_RE.test(o["--expect-session"] || "")) return C.usage("--expect-session must be the full session id (a UUID)");
  if (!o["--ack-file"]) return C.usage("--ack-file is required");
  const sid = C.selfSid();
  if (!sid) return C.usage("this session id cannot be resolved (CLAUDE_CODE_SESSION_ID)");
  const kind = R.kindOf(key);
  const msgId = o["--msg-id"];
  const expectHeading = C.REVIEW_TIMING[kind] ? C.headingOf(C.REVIEW_TIMING[kind]) : null;
  const reply = C.PM.classifyReply(C.readText(o["--ack-file"]) || "", { msgId, expectSession: o["--expect-session"], selfSession: sid, expectHeading });
  const ask = (reason, code) => { print({ DECISION: "ask", REASON: reason, REPLY: reply.reason }); return code || 0; };

  const rec = R.readEntry(sid, key);
  if (rec.unreadable) return ask("state-unreadable", 1);
  if (!rec.entry) return ask("no-request-record");
  if (rec.entry.v !== R.ENTRY_VERSION) return ask("request-record-version");
  const ids = Array.isArray(rec.entry.msg_ids) ? rec.entry.msg_ids : [];
  if (ids[ids.length - 1] !== msgId) return ask("stale-msg-id");

  const d = decide({ kind, reply, resent: Number(rec.entry.resends) >= 1, verdict: () => verdictOf(sid, key) });
  try {
    if (d.decision !== "resend") {
      R.setDecision(sid, key, d.decision);
      print({ DECISION: d.decision, REASON: d.reason, REPLY: reply.reason });
      return 0;
    }
    const b = buildHeader({ agentsFile: o["--agents-file"] });
    if (b.code !== 0) return ask(`resend-header-${b.reason}`);
    const outcome = R.commitResend(sid, key, msgId, b.msgId);
    if (outcome !== "resend") return ask(outcome);
    print({ DECISION: "resend", REASON: d.reason, REPLY: reply.reason, HEADER: b.line, MSG_ID: b.msgId,
      ACK_COMMAND: R.ackCommand(b.msgId, kind), NOTICE: FORMAT_REASONS.includes(d.reason) ? NOTICE : undefined });
    return 0;
  } catch (e) {
    process.stderr.write(`peer-msg: the request record cannot be written: ${e.message}\n`);
    return ask("state-unreadable", 1);
  }
}

module.exports = { resendDecision, decide, FORMAT_REASONS };

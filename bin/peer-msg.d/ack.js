"use strict";
// peer-msg ack --msg-id <uuid> [--timing before-plan-confirm|before-user-verification] — the [peer-ack v1]
// line of the calling session and, with --timing, the heading line naming the duty heading applied (#3171).
// The PM runs the ACK_COMMAND of the request as is, so the ack is never typed by hand.

const C = require("./common");

// compose(msgId, heading) -> {ack, heading} (the two lines; heading undefined when null is given) | {reason}
function compose(msgId, heading) {
  const session = C.selfSid();
  if (!session) return { reason: "this session id cannot be resolved (CLAUDE_CODE_SESSION_ID)" };
  return { ack: C.PM.formatAck({ ackOf: msgId, session }), heading: heading ? C.PM.formatHeading({ ackOf: msgId, heading }) : undefined };
}

function ack(argv) {
  const o = C.flags(argv, ["--msg-id", "--timing"]);
  if (typeof o === "string") return C.usage(o);
  if (!C.MSG_ID_RE.test(o["--msg-id"] || "")) return C.usage("--msg-id must be a UUID");
  const heading = o["--timing"] === undefined ? null : C.headingOf(o["--timing"]);
  if (o["--timing"] !== undefined && !heading) return C.usage(`--timing must be one of ${Object.values(C.REVIEW_TIMING).join(", ")}`);
  const a = compose(o["--msg-id"], heading);
  if (a.reason) return C.usage(a.reason);
  process.stdout.write(`${a.ack}\n${a.heading ? `${a.heading}\n` : ""}`);
  return 0;
}

module.exports = { ack, compose };

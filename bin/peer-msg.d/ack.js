"use strict";
// peer-msg ack --msg-id <uuid> [--timing before-plan-confirm|before-user-verification] — the [peer-ack v1]
// line of the calling session and, with --timing, the heading line naming the duty heading applied (#3171).
// The PM runs the ACK_COMMAND of the request as is, so the ack is never typed by hand.

const C = require("./common");

function ack(argv) {
  const o = C.flags(argv, ["--msg-id", "--timing"]);
  if (typeof o === "string") return C.usage(o);
  if (!C.MSG_ID_RE.test(o["--msg-id"] || "")) return C.usage("--msg-id must be a UUID");
  const heading = o["--timing"] === undefined ? null : C.headingOf(o["--timing"]);
  if (o["--timing"] !== undefined && !heading) return C.usage(`--timing must be one of ${Object.values(C.REVIEW_TIMING).join(", ")}`);
  const session = C.selfSid();
  if (!session) return C.usage("this session id cannot be resolved (CLAUDE_CODE_SESSION_ID)");
  const lines = [C.PM.formatAck({ ackOf: o["--msg-id"], session })];
  if (heading) lines.push(C.PM.formatHeading({ ackOf: o["--msg-id"], heading }));
  process.stdout.write(`${lines.join("\n")}\n`);
  return 0;
}

module.exports = { ack };

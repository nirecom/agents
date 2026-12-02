"use strict";
// peer-msg verify --msg-id <uuid> --expect-session <uuid> --ack-file <path> -> RESULT= then REASON=;
// exit 0 match | 3 no ack | 4 mismatch. RESULT keeps the #2668 match rule (hooks/lib/peer-msg.js
// verifyResultOf); REASON is classifyReply's reason, which says why a reply did not match.

const C = require("./common");
const EXIT = { match: 0, "no-ack": 3, mismatch: 4 };

function verify(argv) {
  const o = C.flags(argv, ["--msg-id", "--expect-session", "--ack-file"]);
  if (typeof o === "string") return C.usage(o);
  if (!C.MSG_ID_RE.test(o["--msg-id"] || "")) return C.usage("--msg-id must be a UUID");
  if (!C.MSG_ID_RE.test(o["--expect-session"] || "")) return C.usage("--expect-session must be the full session id (a UUID)");
  if (!o["--ack-file"]) return C.usage("--ack-file is required");
  const text = C.readText(o["--ack-file"]) || "";
  const ctx = { msgId: o["--msg-id"], expectSession: o["--expect-session"], selfSession: C.selfSid() };
  const result = C.PM.verifyResultOf(text, ctx);
  process.stdout.write(`RESULT=${result}\nREASON=${C.PM.classifyReply(text, ctx).reason}\n`);
  return EXIT[result];
}

module.exports = { verify };

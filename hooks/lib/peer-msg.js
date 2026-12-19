"use strict";
// The [peer-msg v1] header and [peer-ack v1] ack of cross-session messages (#2668). The one
// definition of both formats; bin/peer-msg uses it. Design: docs/architecture/cross-session-messaging.md.
//   header: [peer-msg v1] from-session=<id> msg-id=<uuid> reply-to=<dest> reply-kind=<kind>[ role=pm pm-issues=#A,#B]
//   ack:    [peer-ack v1] ack-of=<msg-id> session=<id>
//   heading: [peer-ack-heading v1] ack-of=<msg-id> heading=<h3 of the applied duty heading>   (#3171)

// "address": the sender's own uds: messaging address (find-peer stage 0, #3056 p3).
const REPLY_KINDS = ["session-id", "ref", "name", "from", "address"];
const SID = "[A-Za-z0-9_-]+";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PM_ISSUES_RE = /^[A-Za-z0-9_./-]*#[1-9][0-9]*(?:,[A-Za-z0-9_./-]*#[1-9][0-9]*)*$/;
const HEADER_RE = new RegExp(`^\\[peer-msg v1\\] from-session=(${SID}) msg-id=(${UUID}) reply-to=(.+?) reply-kind=(${REPLY_KINDS.join("|")})(?: role=(pm) pm-issues=(\\S+))?\\r?$`);
const ACK_RE = new RegExp(`^\\[peer-ack v1\\] ack-of=(${UUID}) session=(${SID})\\r?$`);
const HEADING_RE = new RegExp(`^\\[peer-ack-heading v1\\] ack-of=(${UUID}) heading=(\\S[^\\r\\n]*?)\\r?$`);
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

// formatHeader({fromSession, msgId, replyTo, replyKind, role?, pmIssues?}) -> the header line;
// throws on a field that would not parse back.
function formatHeader(h) {
  const base = `[peer-msg v1] from-session=${h.fromSession} msg-id=${h.msgId} reply-to=${h.replyTo} reply-kind=${h.replyKind}`;
  const text = h.role ? `${base} role=${h.role} pm-issues=${h.pmIssues}` : base;
  if (CONTROL_RE.test(text) || !parseHeader(text)) throw new Error("peer-msg: a header field is malformed");
  return text;
}

// parseHeader(text) -> {fromSession, msgId, replyTo, replyKind[, role, pmIssues]} of the first line, or null.
function parseHeader(text) {
  const m = HEADER_RE.exec(String(text).split("\n")[0]);
  if (!m) return null;
  if (m[5] && !PM_ISSUES_RE.test(m[6])) return null;
  const h = { fromSession: m[1], msgId: m[2], replyTo: m[3], replyKind: m[4] };
  if (m[5]) Object.assign(h, { role: m[5], pmIssues: m[6] });
  return h;
}

function formatAck(a) {
  const text = `[peer-ack v1] ack-of=${a.ackOf} session=${a.session}`;
  if (!parseAck(text)) throw new Error("peer-msg: an ack field is malformed");
  return text;
}

// parseAck(text) -> {ackOf, session} when text is exactly one ack line, else null.
function parseAck(text) {
  const m = ACK_RE.exec(String(text));
  return m ? { ackOf: m[1], session: m[2] } : null;
}

// formatHeading({ackOf, heading}) -> the heading line sent after a review ack (#3171); throws on a malformed field.
function formatHeading(h) {
  const text = `[peer-ack-heading v1] ack-of=${h.ackOf} heading=${h.heading}`;
  const back = CONTROL_RE.test(text) ? null : parseHeading(text);
  if (!back || back.heading !== h.heading) throw new Error("peer-msg: a heading field is malformed");
  return text;
}

// parseHeading(text) -> {ackOf, heading} when text is exactly one heading line, else null.
function parseHeading(text) {
  const m = HEADING_RE.exec(String(text));
  return m ? { ackOf: m[1], heading: m[2] } : null;
}

// The explicit ids of a reply: <key>=<value> anywhere on a line other than a header line.
const ID_KEYS = ["ack-of", "msg-id", "reply-to-msg-id"];
const SESSION_KEYS = ["reply-to", "session"];
const EXPLICIT_RE = /(?<![A-Za-z0-9_-])(reply-to-msg-id|ack-of|msg-id|reply-to|session)=([A-Za-z0-9_-]+)/g;
const UUID_G = new RegExp(UUID, "g");
const MARKER_RE = /^\s*\[peer-(ack|msg)/;

// A reply that opens with the peer's own header and then a broken ack of this msg-id is a slip, not a new message.
function isHeaderedReply(lines, broken, headers, ctx) {
  const [first, next] = lines.filter((l) => l.trim() !== "");
  return headers.length === 1 && parseHeader(first)?.fromSession === ctx.expectSession && broken.includes(next)
    && MARKER_RE.exec(next)[1] === "ack"
    && [...next.matchAll(EXPLICIT_RE)].some(([, k, v]) => ID_KEYS.includes(k) && v === ctx.msgId);
}

// classifyReply(text, {msgId, expectSession, selfSession, expectHeading?}) -> {reason, cls}. The precedence
// (match, conflict, format, free-text, no-reply) and every reason: docs/architecture/cross-session-messaging/ack-resend.md.
function classifyReply(text, ctx) {
  const out = (reason, cls) => ({ reason, cls });
  const lines = String(text == null ? "" : text).split("\n").map((l) => l.replace(/\r$/, ""));
  if (!lines.some((l) => l.trim() !== "")) return out("no-reply", "none");
  const acks = lines.map(parseAck).filter(Boolean);
  const own = (s) => typeof s === "string" && s !== "";
  if (acks.some((a) => a.ackOf === ctx.msgId && a.session === ctx.expectSession)) {
    if (!own(ctx.expectHeading)) return out("match", "match");
    const ok = lines.map(parseHeading).some((h) => h && h.ackOf === ctx.msgId && h.heading === ctx.expectHeading);
    return ok ? out("match", "match") : out("heading-mismatch", "format");
  }
  const headers = lines.filter((l) => parseHeader(l));
  const ids = [];
  for (const l of lines.filter((x) => !parseHeader(x))) for (const m of l.matchAll(EXPLICIT_RE)) ids.push([m[1], m[2]]);
  const known = [ctx.expectSession, ctx.selfSession].filter(own);
  if (ids.some(([k, v]) => ID_KEYS.includes(k) && v !== ctx.msgId)) return out("other-msg-id", "conflict");
  if (ids.some(([k, v]) => SESSION_KEYS.includes(k) && !known.includes(v))) return out("third-party-session", "conflict");
  const broken = lines.filter((l) => MARKER_RE.test(l) && !parseAck(l) && !parseHeading(l) && !parseHeader(l));
  const allowed = [ctx.msgId, ...known];
  if (broken.some((l) => (l.match(UUID_G) || []).some((u) => !allowed.includes(u)))) return out("foreign-id", "conflict");
  if (headers.length > 0 && !isHeaderedReply(lines, broken, headers, ctx)) return out("peer-message", "conflict");
  if (own(ctx.selfSession) && acks.some((a) => a.ackOf === ctx.msgId && a.session === ctx.selfSession)) return out("session-self", "format");
  if (broken.some((l) => MARKER_RE.exec(l)[1] === "ack")) return out("key-variant", "format");
  if (broken.length > 0) return out("own-format", "format");
  return out("free-text", "format");
}

// verifyResultOf(text, {msgId, expectSession}) -> match | mismatch | no-ack: an ack of msgId from the expected
// session matches; an ack of msgId from another session is a mismatch. Never loosened by classifyReply.
function verifyResultOf(text, ctx) {
  const acks = String(text == null ? "" : text).split("\n").map((l) => parseAck(l)).filter((a) => a && a.ackOf === ctx.msgId);
  if (acks.length === 0) return "no-ack";
  return acks.some((a) => a.session === ctx.expectSession) ? "match" : "mismatch";
}

module.exports = {
  REPLY_KINDS, PM_ISSUES_RE, formatHeader, parseHeader, formatAck, parseAck, formatHeading, parseHeading, classifyReply, verifyResultOf,
};

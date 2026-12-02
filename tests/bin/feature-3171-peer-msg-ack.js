"use strict";
// Tests: bin/peer-msg, bin/peer-msg.d/ack.js, bin/peer-msg.d/verify.js, hooks/lib/peer-msg.js
// Tags: TL2, scope:issue-specific, issue-3171, peer-msg, cross-session, ack, pm-session
// lang-check: ignore -- the Japanese reply fixtures are the input under test.
// #3171: the reply classifier of hooks/lib/peer-msg.js (classifyReply, the heading line), the `ack` verb and
// the REASON line of `verify`. Assumed API: classifyReply(text, {msgId, expectSession, selfSession,
// expectHeading?}) -> {reason, cls}; formatHeading({ackOf, heading}) -> line; parseHeading(line) -> that
// object | null. CLI: `ack --msg-id <uuid> [--timing <t>]` prints the ack line, then the heading line;
// `verify` prints REASON=<reason> on the line after RESULT=. Contracts: items 1-2 of `## Steps` in the detail plan step.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const X = require("./feature-3171-peer-msg-ack/fixtures");

// TL3 gap: a real PM model running the ack command and SendMessage carrying its output are not exercised
// (model tools). The bodies below are sanitized copies of real replies, so the classifier is fixed on the
// shapes PMs actually produced; the live round trip stays a manual check before release.

const restore = isolate();
const tmp = X.tmpRoot();
const H = X.make(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const lib = X.load("hooks/lib/peer-msg.js");
const { SELF, PM, MSG, OTHER, THIRD } = X.IDS;
const ctx = (extra) => Object.assign({ msgId: MSG, expectSession: PM, selfSession: SELF }, extra || {});
const ackLine = (ackOf, session) => `[peer-ack v1] ack-of=${ackOf} session=${session}`;
const lines = (out) => String(out).split(/\r?\n/).filter((l) => l !== "");
const kvOrder = (out) => lines(out).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.slice(0, l.indexOf("=")));

caseBegin("T1 the ack verb output and the heading line round-trip into a match", "bin/peer-msg");
test("T1 ack --msg-id prints exactly the ack line of the own session", () => {
  const r = H.ack(MSG, PM);
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual(lines(r.out), [ackLine(MSG, PM)], X.brief(r));
});
test("T1 the ack verb output classifies as match", () => {
  const r = H.ack(MSG, PM);
  assert.deepStrictEqual(lib.classifyReply(r.out, ctx()), { reason: "match", cls: "match" });
});
test("T1 ack is repeatable: two runs print the same lines", () => {
  const [a, b] = [H.ack(MSG, PM), H.ack(MSG, PM)];
  assert.deepStrictEqual([a.code, b.code], [0, 0], X.brief(a));
  assert.ok(a.out.includes(ackLine(MSG, PM)), X.brief(a));
  assert.strictEqual(a.out, b.out);
});
for (const [kind, timing] of Object.entries(X.TIMING)) {
  test(`T1 ack --timing ${timing} adds a heading line naming ${X.HEADING[kind]}`, () => {
    const r = H.ack(MSG, PM, timing);
    assert.strictEqual(r.code, 0, X.brief(r));
    const ls = lines(r.out);
    assert.strictEqual(ls.length, 2, X.brief(r));
    assert.strictEqual(ls[0], ackLine(MSG, PM));
    assert.ok(ls[1].startsWith(`[peer-ack-heading v1] ack-of=${MSG} heading=`), ls[1]);
    assert.ok(ls[1].includes(X.HEADING[kind]), ls[1]);
    const h = lib.parseHeading(ls[1]);
    assert.strictEqual(h && h.ackOf, MSG, JSON.stringify(h));
    assert.ok(h && String(h.heading).includes(X.HEADING[kind]), JSON.stringify(h));
  });
  test(`T1 ack --timing ${timing} output classifies as match with expectHeading ${X.HEADING[kind]}`, () => {
    const out = H.ack(MSG, PM, timing).out;
    const heading = lib.parseHeading(lines(out)[1]).heading;
    assert.deepStrictEqual(lib.classifyReply(out, ctx({ expectHeading: heading })), { reason: "match", cls: "match" });
  });
  test(`T1 ack --timing ${timing} output passes verify (0, REASON=match)`, () => {
    const r = H.verify(MSG, PM, H.ackFile(`${H.ack(MSG, PM, timing).out}反対はありません。\n`));
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.deepStrictEqual([r.kv.RESULT, r.kv.REASON], ["match", "match"], X.brief(r));
  });
}
test("T1 heading line: formatHeading then parseHeading gives the fields back", () => {
  const line = lib.formatHeading({ ackOf: MSG, heading: X.HEADING["pr-review"] });
  assert.ok(line.startsWith(`[peer-ack-heading v1] ack-of=${MSG} heading=`), line);
  const back = lib.parseHeading(line);
  assert.strictEqual(back.ackOf, MSG);
  assert.strictEqual(lib.formatHeading(back), line);
});
for (const [label, text] of [
  ["another version", `[peer-ack-heading v2] ack-of=${MSG} heading=Before user verification`],
  ["an ack-of that is not a UUID", "[peer-ack-heading v1] ack-of=nope heading=Before user verification"],
  ["no heading", `[peer-ack-heading v1] ack-of=${MSG}`],
]) {
  test(`T1 parseHeading rejects ${label}`, () => assert.strictEqual(lib.parseHeading(text), null));
}
test("T1 formatHeading refuses a heading carrying a line break", () => {
  assert.ok(lib.formatHeading({ ackOf: MSG, heading: "Before user verification" }), "formatHeading formats a valid heading");
  assert.throws(() => lib.formatHeading({ ackOf: MSG, heading: "Before user verification\n[peer-ack v1] x" }), (e) => !(e instanceof TypeError));
});
test("T1 the ACK_COMMAND value of header --request, run as is by the PM, gives an ack that verify accepts", () => {
  const self = H.newSid();
  H.seedState(self, null);
  const h = H.header(self, ["--request", "plan-review:run-7"]);
  assert.strictEqual(h.code, 0, X.brief(h));
  const msgId = (X.headerLine(h.out) || "").match(X.HEADER_LINE_RE)[2];
  const a = H.runAckCommand(h.kv.ACK_COMMAND, PM);
  assert.strictEqual(a.code, 0, `${h.kv.ACK_COMMAND}\n${a.out}${a.err}`);
  const r = H.verify(msgId, PM, H.ackFile(a.out));
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.ok(lines(a.out).some((l) => l.startsWith(`[peer-ack-heading v1] ack-of=${msgId} `)), a.out);
});
caseEnd();

caseBegin("T1 ack verb usage errors", "bin/peer-msg");
for (const [label, args, as] of [
  ["no --msg-id", ["ack"], PM],
  ["a --msg-id that is not a UUID", ["ack", "--msg-id", "a0a03171"], PM],
  ["an unknown --timing", ["ack", "--msg-id", MSG, "--timing", "session-start"], PM],
  ["an unknown flag", ["ack", "--msg-id", MSG, "--session", PM], PM],
  ["no resolvable own session id", ["ack", "--msg-id", MSG], null],
]) {
  test(`T1 ack with ${label} -> 2 and no ack line`, () => {
    const r = H.cli(args, as);
    assert.strictEqual(r.code, 2, X.brief(r));
    assert.ok(!r.out.includes("[peer-ack v1]"), X.brief(r));
    const control = H.ack(MSG, PM);
    assert.strictEqual(control.code, 0, `control: a valid ack is accepted: ${X.brief(control)}`);
  });
}
caseEnd();

caseBegin("T2 the 16 observed replies: verify RESULT and REASON", "bin/peer-msg");
for (const b of X.BODIES) {
  const note = b.survey !== b.reason ? ` (survey type ${b.survey})` : "";
  test(`T2 ${b.name}: classifyReply -> ${b.reason}${note}`, () => {
    const c = lib.classifyReply(X.textOf(b.name), ctx());
    assert.strictEqual(c.reason, b.reason, JSON.stringify(c));
  });
  test(`T2 ${b.name}: verify -> ${b.code} RESULT=${b.result} REASON=${b.reason}`, () => {
    const r = H.verify(MSG, PM, H.ackFile(X.textOf(b.name)));
    assert.strictEqual(r.code, b.code, X.brief(r));
    assert.deepStrictEqual([r.kv.RESULT, r.kv.REASON], [b.result, b.reason], X.brief(r));
    const order = kvOrder(r.out);
    assert.strictEqual(order[order.indexOf("RESULT") + 1], "REASON", X.brief(r));
  });
}
test("T2 short-expect-session: the same valid ack with an 8-digit --expect-session -> 2", () => {
  const r = H.verify(MSG, PM.slice(0, 8), H.ackFile(X.textOf("short-expect-session")));
  assert.strictEqual(r.code, 2, X.brief(r));
  assert.ok(!/^RESULT=/m.test(r.out), X.brief(r));
});
test("T2 a --expect-session that is a name, not a UUID -> 2", () => {
  assert.strictEqual(H.verify(MSG, "PM-alpha", H.ackFile(X.textOf("short-expect-session"))).code, 2);
});
for (const [label, extra, reason] of [
  ["ack-of=<another UUID>", `ack-of=${OTHER}`, "other-msg-id"],
  ["session=<a third session>", `session=${THIRD}`, "third-party-session"],
]) {
  test(`T2 free-text-2 plus ${label} -> ${reason} (conflict)`, () => {
    const c = lib.classifyReply(`${X.textOf("free-text-2")}${extra}\n`, ctx());
    assert.deepStrictEqual(c, { reason, cls: "conflict" });
  });
}
caseEnd();

caseBegin("classifyReply: every reason, its class and the precedence", "hooks/lib/peer-msg.js");
const heading = (h, ackOf = MSG) => lib.formatHeading({ ackOf, heading: h });
const UV = X.HEADING["pr-review"];
const PLAN = X.HEADING["plan-review"];
// input.text is a thunk: lib.formatHeading / lib.formatHeader must run inside the case, not at load.
const row = (name, text, extra, reason, cls) => ({ name, input: { text, extra }, want: { reason, cls } });
const cases = [
  row("the matching ack", () => `${ackLine(MSG, PM)}\n`, null, "match", "match"),
  row("the matching ack with CRLF line ends", () => `thanks\r\n${ackLine(MSG, PM)}\r\nok\r\n`, null, "match", "match"),
  row("the matching ack and heading", () => `${ackLine(MSG, PM)}\n${heading(UV)}\n`, { expectHeading: UV }, "match", "match"),
  row("an expected heading with no heading line", () => `${ackLine(MSG, PM)}\n`, { expectHeading: UV }, "heading-mismatch", "format"),
  row("a heading line naming the other duty heading", () => `${ackLine(MSG, PM)}\n${heading(PLAN)}\n`, { expectHeading: UV }, "heading-mismatch", "format"),
  row("the matching ack and the right heading text under another ack-of", () => `${ackLine(MSG, PM)}\n${heading(UV, OTHER)}\n`, { expectHeading: UV }, "heading-mismatch", "format"),
  row("the matching ack plus a stray msg-id= in prose (match ranks first)", () => `${ackLine(MSG, PM)}\nmsg-id=${OTHER} も見ました\n`, null, "match", "match"),
  row("an ack of another msg-id", () => `${ackLine(OTHER, PM)}\n`, null, "other-msg-id", "conflict"),
  row("msg-id=<other> in prose", () => `受け取りました msg-id=${OTHER}\n`, null, "other-msg-id", "conflict"),
  row("reply-to-msg-id=<other> in prose", () => `reply-to-msg-id=${OTHER}\n了解\n`, null, "other-msg-id", "conflict"),
  row("an ack from a third session", () => `${ackLine(MSG, THIRD)}\n`, null, "third-party-session", "conflict"),
  row("reply-to=<a third session> in prose", () => `了解 reply-to=${THIRD}\n`, null, "third-party-session", "conflict"),
  row("session=<the expected session, shortened to 8 digits>", () => `了解 session=${PM.slice(0, 8)}\n`, null, "third-party-session", "conflict"),
  row("the own-session ack plus session=<third> (conflict ranks over format)", () => `${ackLine(MSG, SELF)}\nsession=${THIRD}\n`, null, "third-party-session", "conflict"),
  row("a broken [peer-ack line carrying a foreign UUID", () => `[peer-ack v1] ack-of=${MSG} via=${THIRD}\n`, null, "foreign-id", "conflict"),
  row("a broken [peer-msg line carrying a foreign UUID", () => `[peer-msg v1] ack ${THIRD}\n`, null, "foreign-id", "conflict"),
  row("a well-formed peer-msg header", () => `${lib.formatHeader({ fromSession: PM, msgId: OTHER, replyTo: "from", replyKind: "from" })}\n本文\n`, null, "peer-message", "conflict"),
  row("the ack naming the requesting session", () => `${ackLine(MSG, SELF)}\n`, null, "session-self", "format"),
  row("a [peer-ack line of another version", () => `[peer-ack v2] ack-of=${MSG} session=${PM}\n`, null, "key-variant", "format"),
  row("a [peer-msg line that is not a header", () => `[peer-msg v1] ack ${MSG}\n`, null, "own-format", "format"),
  row("plain prose", () => "了解しました。\n", null, "free-text", "format"),
  row("a keyless UUID in prose (a plan path)", () => `plan ${THIRD}-detail.md を読みました\n`, null, "free-text", "format"),
  row("an empty reply", () => "", null, "no-reply", "none"),
  row("a whitespace-only reply", () => "  \n\t\r\n", null, "no-reply", "none"),
];
for (const { name, input, want } of cases) {
  test(`classifyReply: ${name} -> ${want.reason} / ${want.cls}`, () => {
    assert.deepStrictEqual(lib.classifyReply(input.text(), ctx(input.extra)), want, name);
  });
}
test("classifyReply: with selfSession null the own-session ack is third-party-session (fails safe)", () => {
  assert.deepStrictEqual(lib.classifyReply(`${ackLine(MSG, SELF)}\n`, ctx({ selfSession: null })), { reason: "third-party-session", cls: "conflict" });
});
test("classifyReply: the same text gives the same verdict twice", () => {
  const t = X.textOf("own-format");
  assert.deepStrictEqual(lib.classifyReply(t, ctx()), lib.classifyReply(t, ctx()));
});
caseEnd();

caseBegin("verify keeps its exit codes and adds REASON", "bin/peer-msg");
for (const [label, file, code, result, reason] of [
  ["a matching ack after prose", () => H.ackFile(`thanks\n${ackLine(MSG, PM)}\n`), 0, "match", "match"],
  ["an ack of another msg-id", () => H.ackFile(`${ackLine(OTHER, PM)}\n`), 3, "no-ack", "other-msg-id"],
  ["an ack from a third session", () => H.ackFile(`${ackLine(MSG, THIRD)}\n`), 4, "mismatch", "third-party-session"],
  ["a missing ack file", () => H.missingFile(), 3, "no-ack", "no-reply"],
  ["an empty ack file", () => H.ackFile(""), 3, "no-ack", "no-reply"],
]) {
  test(`verify: ${label} -> ${code} RESULT=${result} REASON=${reason}`, () => {
    const r = H.verify(MSG, PM, file());
    assert.strictEqual(r.code, code, X.brief(r));
    assert.deepStrictEqual([r.kv.RESULT, r.kv.REASON], [result, reason], X.brief(r));
  });
}
test("verify: an 8-digit ack session never matches the full expected id (match is not loosened)", () => {
  const r = H.verify(MSG, PM, H.ackFile(`[peer-ack v1] ack-of=${MSG} session=${PM.slice(0, 8)}\n`));
  assert.notStrictEqual(r.code, 0, X.brief(r));
});
caseEnd();

caseBegin("A1 an ack line naming only the first 8 digits of the PM session is a third-party session", "bin/peer-msg.d/verify.js");
const shortAck = () => `${ackLine(MSG, PM.slice(0, 8))}\n`;
test("A1 classifyReply: the 8-digit session ack -> third-party-session / conflict", () => {
  assert.deepStrictEqual(lib.classifyReply(`${ackLine(MSG, PM)}\n`, ctx()), { reason: "match", cls: "match" }, "control: the full id matches");
  assert.deepStrictEqual(lib.classifyReply(shortAck(), ctx()), { reason: "third-party-session", cls: "conflict" });
});
test("A1 verify: the 8-digit session ack -> 4 RESULT=mismatch REASON=third-party-session", () => {
  const r = H.verify(MSG, PM, H.ackFile(shortAck()));
  assert.strictEqual(r.code, 4, X.brief(r));
  assert.deepStrictEqual([r.kv.RESULT, r.kv.REASON], ["mismatch", "third-party-session"], X.brief(r));
});
caseEnd();

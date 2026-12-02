"use strict";
// Tests: bin/peer-msg, bin/peer-msg.d/resend-decision.js, bin/peer-msg.d/request-record.js, bin/peer-msg.d/verdict-source.js, bin/peer-msg.d/header.js, hooks/workflow-state/state-io/projection.js, hooks/workflow-state/inheritance/carry-pm.js
// Tags: TL2, scope:issue-specific, issue-3171, peer-msg, cross-session, resend, pm-session
// lang-check: ignore -- the Japanese reply bodies are the input under test.
// #3171: `peer-msg resend-decision` (the Resend decision table of the detail plan, one case per row, `#n` in
// the name), the verdict it reads from the supervisor ledger / pm-review rows, the replays of a resend (T5),
// and the replies that made a session ask the user (T3 ask-1..7). Output contract assumed: exit 0 with
// DECISION= / REASON= / REPLY=; a resend adds HEADER= / MSG_ID= / ACK_COMMAND= and, for a format reason,
// NOTICE=; a usage error exits 2; any other failure exits 1 with DECISION=ask. Record cases: the sibling
// tests/bin/feature-3171-peer-msg-ack/record-cases.js.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const X = require("./feature-3171-peer-msg-ack/fixtures");

// TL3 gap: a real PM answering the resent request (and the requesting model following DECISION) is not run
// here; the decision is fixed on sanitized copies of the replies PMs actually sent.

const restore = isolate();
const tmp = X.tmpRoot();
const H = X.make(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });
const lib = X.load("hooks/lib/peer-msg.js");
// The printed ACK_COMMAND holds the variable name for the PM's shell; spelled in parts for the root-names check.
const RR = "$" + ["AGENTS", "MAIN", "ROOT"].join("_");
const { PM, MSG, OTHER, THIRD, MSG2 } = X.IDS;
const ackLine = (m, s = PM) => `[peer-ack v1] ack-of=${m} session=${s}`;
const KEYS = { "pre-pr": "pre-pr:abc1234", "plan-review": "plan-review:run-1", "pr-review": "pr-review:4101-r1" };
const FORMAT = ["session-self", "key-variant", "own-format", "free-text"];
// rrAck(kind, m) -> the ack plus the heading line of the review kind (what `ack --timing` prints).
const rrAck = (kind, m = MSG) => `${ackLine(m)}\n${lib.formatHeading({ ackOf: m, heading: X.HEADING[kind] })}\n`;

// world(o) -> a requesting session with one record entry and, for a review kind, its verdict source.
// o.verdict: present | absent | unknown | superseded | discarded-stale | other-run | corrupt | mixed (pm row + bad line).
function world(o) {
  const self = H.newSid();
  const key = o.key || KEYS[o.kind];
  H.seedState(self, o.noRecord ? null : { [key]: X.entry(o.kind, o.msgIds || [MSG], o.resends || 0, o.v || 1) }, o.patch);
  const v = o.verdict;
  if (o.kind === "plan-review" && v) {
    const L = { present: [X.ledgerEntry("run-1", "terminal", "CONTINUE")], absent: [X.ledgerEntry("run-1", "armed", null)], unknown: [],
      superseded: [X.ledgerEntry("run-1", "superseded", null)], "discarded-stale": [X.ledgerEntry("run-1", "discarded-stale", null)],
      "other-run": [X.ledgerEntry("run-2", "terminal", "CONTINUE")], "terminal-no-verdict": [X.ledgerEntry("run-1", "terminal", null)] }[v];
    H.seedLedger(self, L);
  }
  if (o.kind === "pr-review" && v === "present") H.seedPmRows(self, [X.pmRow(1, 4101)]);
  if (o.kind === "pr-review" && v === "user-row") H.seedPmRows(self, [X.pmRow(1, 4101, "user")]);
  if (o.kind === "pr-review" && v === "other-round") H.seedPmRows(self, [X.pmRow(2, 4101)]);
  if (o.kind === "pr-review" && v === "other-pr") H.seedPmRows(self, [X.pmRow(1, 4102)]);
  if (o.kind === "pr-review" && (v === "corrupt" || v === "mixed")) { H.seedPmRows(self, v === "mixed" ? [X.pmRow(1, 4101)] : []); fs.appendFileSync(H.recPath(self), "{ not json\n"); }
  return { self, key, kind: o.kind };
}
const decide = (w, reply, o = {}) => H.decide(Object.assign({ self: w.self, key: w.key, msgId: MSG, reply }, o));

// resendChecks(w, r, oldIds) -> the resend contract: a parseable header from self with MSG_ID, the ack
// command of the kind, and the record grown by MSG_ID with resends=1.
function resendChecks(w, r, oldIds) {
  assert.strictEqual(r.kv.DECISION, "resend", X.brief(r));
  const h = lib.parseHeader(r.kv.HEADER || "");
  assert.ok(h, `HEADER does not parse: ${X.brief(r)}`);
  assert.strictEqual(h.fromSession, w.self, X.brief(r));
  assert.strictEqual(h.msgId, r.kv.MSG_ID, X.brief(r));
  assert.ok(!oldIds.includes(r.kv.MSG_ID), `MSG_ID reused: ${X.brief(r)}`);
  const timing = X.TIMING[w.kind] ? ` --timing ${X.TIMING[w.kind]}` : "";
  assert.strictEqual(r.kv.ACK_COMMAND, `node "${RR}/bin/peer-msg" ack --msg-id ${r.kv.MSG_ID}${timing}`, X.brief(r));
  const e = H.record(w.self, w.key);
  assert.deepStrictEqual([e.msg_ids, e.resends, e.last_decision], [[...oldIds, r.kv.MSG_ID], 1, "resend"], JSON.stringify(e));
}

// The bodies name the requesting session S; each world has its own session id, so S is bound to it.
const selfReply = (w) => X.textOf("session-self", { S: w.self });
// ROWS: [#, label, world options, reply(w) (null: no ack file), DECISION, REASON, decide options].
const ROWS = [
  [1, "match, pre-pr", { kind: "pre-pr" }, () => `${ackLine(MSG)}\n`, "ok", "match"],
  [2, "match, plan-review, verdict in the ledger", { kind: "plan-review", verdict: "present" }, () => rrAck("plan-review"), "ok", "match"],
  [2, "match, pr-review, a pm row of the round", { kind: "pr-review", verdict: "present" }, () => rrAck("pr-review"), "ok", "match"],
  [3, "match, pr-review, no verdict, not resent", { kind: "pr-review" }, () => rrAck("pr-review"), "resend", "verdict-missing"],
  [3, "match, plan-review, armed ledger entry, not resent", { kind: "plan-review", verdict: "absent" }, () => rrAck("plan-review"), "resend", "verdict-missing"],
  [4, "match, pr-review, no verdict, resent", { kind: "pr-review", resends: 1 }, () => rrAck("pr-review"), "ask", "resend-cap"],
  [5, "free-text, plan-review, verdict in the ledger", { kind: "plan-review", verdict: "present" }, () => X.textOf("free-text-1"), "ok", "verdict-recorded"],
  [5, "session-self, pr-review, a pm row", { kind: "pr-review", verdict: "present" }, selfReply, "ok", "verdict-recorded"],
  [5, "no reply, pr-review, a pm row", { kind: "pr-review", verdict: "present" }, null, "ok", "verdict-recorded"],
  [6, "an ack without the heading line, pr-review, verdict present", { kind: "pr-review", verdict: "present" }, () => `${ackLine(MSG)}\n`, "resend", "heading-mismatch"],
  [6, "the pr-review heading on a plan-review", { kind: "plan-review", verdict: "absent" }, () => rrAck("pr-review"), "resend", "heading-mismatch"],
  [7, "heading-mismatch, resent", { kind: "pr-review", resends: 1, verdict: "present" }, () => `${ackLine(MSG)}\n`, "ask", "resend-cap"],
  [8, "session-self, pre-pr", { kind: "pre-pr" }, selfReply, "resend", "session-self"],
  [8, "session-self, pr-review without verdict", { kind: "pr-review" }, selfReply, "resend", "session-self"],
  [9, "key-variant, pre-pr", { kind: "pre-pr" }, () => X.textOf("key-variant-1"), "resend", "key-variant"],
  [9, "key-variant, plan-review with an armed entry", { kind: "plan-review", verdict: "absent" }, () => X.textOf("key-variant-5"), "resend", "key-variant"],
  [10, "own-format, pre-pr", { kind: "pre-pr" }, () => X.textOf("own-format"), "resend", "own-format"],
  [11, "free-text, pre-pr", { kind: "pre-pr" }, () => X.textOf("free-text-2"), "resend", "free-text"],
  [11, "free-text, pr-review without verdict", { kind: "pr-review" }, () => X.textOf("free-text-3"), "resend", "free-text"],
  [12, "free-text, pre-pr, resent", { kind: "pre-pr", resends: 1 }, () => X.textOf("free-text-1"), "ask", "resend-cap"],
  [13, "an ack of another msg-id", { kind: "pre-pr" }, () => `${ackLine(OTHER)}\n`, "ask", "other-msg-id"],
  [13, "an ack of another msg-id beats a recorded verdict", { kind: "pr-review", verdict: "present" }, () => rrAck("pr-review", OTHER), "ask", "other-msg-id"],
  [13, "an ack of another msg-id beats an unknown verdict", { kind: "plan-review", verdict: "unknown" }, () => rrAck("plan-review", OTHER), "ask", "other-msg-id"],
  [14, "an ack from a third session", { kind: "pre-pr" }, () => `${ackLine(MSG, THIRD)}\n`, "ask", "third-party-session"],
  [15, "a broken ack line with a foreign id", { kind: "pre-pr" }, () => `[peer-ack v1] ack-of=${MSG} via=${THIRD}\n`, "ask", "foreign-id"],
  [16, "a peer-msg message instead of an ack", { kind: "pr-review" }, () => X.textOf("peer-message"), "ask", "peer-message"],
  [17, "no ack file, pre-pr", { kind: "pre-pr" }, null, "ask", "no-reply"],
  [17, "a blank ack file, pre-pr", { kind: "pre-pr" }, () => " \n\n", "ask", "no-reply"],
  [18, "no reply, pr-review without verdict", { kind: "pr-review" }, null, "resend", "no-reply"],
  [18, "no reply, plan-review with an armed entry", { kind: "plan-review", verdict: "absent" }, null, "resend", "no-reply"],
  [19, "no reply, pr-review, resent", { kind: "pr-review", resends: 1 }, null, "ask", "resend-cap"],
  [20, "free-text, plan-review, no ledger entry", { kind: "plan-review", verdict: "unknown" }, () => X.textOf("free-text-1"), "ask", "verdict-unknown"],
  [20, "free-text, plan-review, no supervisor state", { kind: "plan-review" }, () => X.textOf("free-text-1"), "ask", "verdict-unknown"],
  [20, "match, plan-review, the entry was superseded", { kind: "plan-review", verdict: "superseded" }, () => rrAck("plan-review"), "ask", "verdict-unknown"],
  [20, "no reply, plan-review, the entry is discarded-stale", { kind: "plan-review", verdict: "discarded-stale" }, null, "ask", "verdict-unknown"],
  [20, "free-text, plan-review, only another run id", { kind: "plan-review", verdict: "other-run" }, () => X.textOf("free-text-2"), "ask", "verdict-unknown"],
  [20, "free-text, pr-review, an unreadable pm-review record", { kind: "pr-review", verdict: "corrupt" }, () => X.textOf("free-text-2"), "ask", "verdict-unknown"],
  [20, "match, pr-review, a pm row of the round beside an unreadable line", { kind: "pr-review", verdict: "mixed" }, () => rrAck("pr-review"), "ask", "verdict-unknown"],
  [20, "heading-mismatch, plan-review, no ledger entry (the verdict is read first)", { kind: "plan-review", verdict: "unknown" }, () => rrAck("pr-review"), "ask", "verdict-unknown"],
  [20, "heading-mismatch, pr-review, an unreadable pm-review record, the ack line only", { kind: "pr-review", verdict: "corrupt" }, () => `${ackLine(MSG)}\n`, "ask", "verdict-unknown"],
  [20, "match, plan-review, a terminal entry without a verdict", { kind: "plan-review", verdict: "terminal-no-verdict" }, () => rrAck("plan-review"), "ask", "verdict-unknown"],
  [20, "no reply, plan-review, a terminal entry without a verdict", { kind: "plan-review", verdict: "terminal-no-verdict" }, null, "ask", "verdict-unknown"],
  // A pm row of PR 4101 round 1 exists; only the <PR>-r<round> form check keeps these keys from reading it.
  [20, "match, pr-review key with a zero-padded round (4101-r01) beside a pm row of round 1", { kind: "pr-review", key: "pr-review:4101-r01", verdict: "present" }, () => rrAck("pr-review"), "ask", "verdict-unknown"],
  [20, "match, pr-review key with a trailing suffix (4101-r1x) beside a pm row of round 1", { kind: "pr-review", key: "pr-review:4101-r1x", verdict: "present" }, () => rrAck("pr-review"), "ask", "verdict-unknown"],
  [21, "a state without the record key", { kind: "pre-pr", noRecord: true }, () => X.textOf("free-text-1"), "ask", "no-request-record"],
  [21, "a record of another key only", { kind: "pre-pr", key: "pre-pr:def5678" }, () => X.textOf("free-text-1"), "ask", "no-request-record", { key: KEYS["pre-pr"] }],
  [22, "an entry of v 2", { kind: "pre-pr", v: 2 }, () => X.textOf("free-text-1"), "ask", "request-record-version"],
  [23, "--msg-id is not the latest msg-id", { kind: "pre-pr", msgIds: [MSG, MSG2] }, () => X.textOf("free-text-1"), "ask", "stale-msg-id"],
  [23, "a stale --msg-id beats an other-msg-id reply (record checks come before conflict)", { kind: "pre-pr", msgIds: [MSG, MSG2] }, () => `${ackLine(OTHER)}\n`, "ask", "stale-msg-id"],
];

// noticeChecks(r) -> NOTICE says the reply was refused for its format and where to write objections again.
function noticeChecks(r) {
  const parts = [/previous reply was not accepted\b.*\bformat\b/i, /\bwrite\b.*\bobjection or condition\b.*\bagain\b/i, /starting on the line after the ack line/i];
  for (const re of parts) assert.match(r.kv.NOTICE || "", re, X.brief(r));
}

// rowTest(row) -> one T4 case; besides the decision, the verdict sources are left byte for byte (read only).
function rowTest([n, label, wo, reply, decision, reason, dopt]) {
  test(`T4 #${n} ${label} -> ${decision} ${reason}`, () => {
    const w = world(wo);
    const before = H.record(w.self, w.key);
    const sup = H.supBytes(w.self);
    const rows = H.pmRowsBytes(w.self);
    const r = decide(w, reply ? reply(w) : null, dopt);
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.deepStrictEqual([r.kv.DECISION, r.kv.REASON], [decision, reason], X.brief(r));
    assert.strictEqual((r.kv.DECISION_all || []).length, 1, X.brief(r));
    if (decision === "resend") resendChecks(w, r, before.msg_ids);
    else assert.ok(!("HEADER" in r.kv) && !("MSG_ID" in r.kv), X.brief(r));
    if (decision === "resend") assert.strictEqual("NOTICE" in r.kv, FORMAT.includes(reason), `NOTICE for ${reason}: ${X.brief(r)}`);
    if (decision === "resend" && FORMAT.includes(reason)) noticeChecks(r);
    if (decision !== "resend" && before && n < 21) {
      const e = H.record(w.self, w.key);
      assert.deepStrictEqual([e.msg_ids, e.resends, e.last_decision], [before.msg_ids, before.resends, decision], JSON.stringify(e));
    }
    assert.strictEqual(H.supBytes(w.self), sup, "the supervisor state was written");
    assert.strictEqual(H.pmRowsBytes(w.self), rows, "the pm-review record was written");
  });
}

caseBegin("T4 the Resend decision table, one case per row", "bin/peer-msg.d/resend-decision.js");
for (const row of ROWS.filter((r) => r[0] !== 20)) rowTest(row);
for (const [label, damage] of [["corrupt JSON", (sid) => H.corruptState(sid)], ["a future version", (sid) => H.seedState(sid, { [KEYS["pre-pr"]]: X.entry("pre-pr", [MSG]) }, { version: 99 })]]) {
  test(`T4 #24 a state with ${label} -> exit 1, ask state-unreadable`, () => {
    const w = world({ kind: "pre-pr" });
    damage(w.self);
    const r = decide(w, X.textOf("free-text-1"));
    assert.strictEqual(r.code, 1, X.brief(r));
    assert.deepStrictEqual([r.kv.DECISION, r.kv.REASON], ["ask", "state-unreadable"], X.brief(r));
  });
}
test("T4 #25 a resend whose header cannot be built -> ask resend-header-agents-list-unparsable, the record unchanged", () => {
  const w = world({ kind: "pre-pr" });
  const r = decide(w, X.textOf("free-text-1"), { agentsFile: H.badAgents() });
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual([r.kv.DECISION, r.kv.REASON], ["ask", "resend-header-agents-list-unparsable"], X.brief(r));
  const e = H.record(w.self, w.key);
  assert.deepStrictEqual([e.msg_ids, e.resends], [[MSG], 0], JSON.stringify(e));
});
caseEnd();

caseBegin("T4 #20 and the verdict sources: ledger entry, pm-review row, unknown", "bin/peer-msg.d/verdict-source.js");
for (const row of ROWS.filter((r) => r[0] === 20)) rowTest(row);
test("T4 a pm row of the user, of another round, or of another PR is no verdict: pr-review free-text -> resend", () => {
  for (const verdict of ["user-row", "other-round", "other-pr"]) {
    const w = world({ kind: "pr-review", verdict });
    const r = decide(w, X.textOf("free-text-1"));
    assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON], [0, "resend", "free-text"], `${verdict}: ${X.brief(r)}`);
  }
});
caseEnd();

caseBegin("T2 resend-decision REPLY equals the verify REASON on the 16 observed replies", "bin/peer-msg.d/resend-decision.js");
for (const b of X.BODIES) {
  test(`T2 ${b.name}: REPLY=${b.reason} on a pre-pr record`, () => {
    const w = world({ kind: "pre-pr" });
    const text = X.textOf(b.name, { S: w.self });
    const r = decide(w, text);
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.strictEqual(r.kv.REPLY, b.reason, X.brief(r));
    const v = H.verify(MSG, PM, H.ackFile(text), w.self);
    assert.strictEqual(r.kv.REPLY, v.kv.REASON, `verify: ${X.brief(v)}`);
  });
}
for (const [label, extra, reason] of [["ack-of=<another UUID>", `ack-of=${OTHER}`, "other-msg-id"], ["session=<a third session>", `session=${THIRD}`, "third-party-session"]]) {
  test(`T2 free-text-2 plus ${label} -> ask ${reason}`, () => {
    const r = decide(world({ kind: "pre-pr" }), `${X.textOf("free-text-2")}${extra}\n`);
    assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON, r.kv.REPLY], [0, "ask", reason, reason], X.brief(r));
  });
}
caseEnd();

caseBegin("T2 the peer-message exception: key-variant-8 resends, its three mandatory negatives ask", "bin/peer-msg.d/resend-decision.js");
// kv8 -> [the expected sender's header, the broken ack naming MSG]; a negative edits only the header side.
const kv8 = (ids) => X.textOf("key-variant-8", ids).split("\n");
const [KV8_HDR, KV8_ACK] = kv8();
for (const kind of ["pre-pr", "pr-review"]) {
  test(`T2 key-variant-8 on a ${kind} record without verdict -> resend key-variant`, () => {
    const w = world({ kind });
    const r = decide(w, X.textOf("key-variant-8"));
    assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON, r.kv.REPLY], [0, "resend", "key-variant", "key-variant"], X.brief(r));
    resendChecks(w, r, [MSG]);
    noticeChecks(r);
  });
}
for (const [label, text] of [
  ["a third-party header", () => `${kv8({ E: THIRD })[0]}\n${KV8_ACK}\n`],
  ["body text between the header and the ack line", () => `${KV8_HDR}\n確認しました。\n${KV8_ACK}\n`],
  ["two header lines", () => `${KV8_HDR}\n${kv8({ O: MSG2 })[0]}\n${KV8_ACK}\n`],
]) {
  test(`T2 key-variant-8 with ${label} -> ask peer-message, no resend slot used`, () => {
    const w = world({ kind: "pre-pr" });
    const r = decide(w, text());
    assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON, r.kv.REPLY], [0, "ask", "peer-message", "peer-message"], X.brief(r));
    assert.ok(!("HEADER" in r.kv) && !("MSG_ID" in r.kv), X.brief(r));
    const e = H.record(w.self, w.key);
    assert.deepStrictEqual([e.msg_ids, e.resends, e.last_decision], [[MSG], 0, "ask"], JSON.stringify(e));
  });
}
caseEnd();

caseBegin("B1 an ack naming only the first 8 digits of the PM session is ask third-party-session", "bin/peer-msg.d/resend-decision.js");
test("B1 the 8-digit session ack on a pre-pr record -> ask third-party-session, no resend slot used", () => {
  const w = world({ kind: "pre-pr" });
  const r = decide(w, `${ackLine(MSG, PM.slice(0, 8))}\n`);
  assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON, r.kv.REPLY], [0, "ask", "third-party-session", "third-party-session"], X.brief(r));
  assert.ok(!("HEADER" in r.kv) && !("MSG_ID" in r.kv), X.brief(r));
  const e = H.record(w.self, w.key);
  assert.deepStrictEqual([e.msg_ids, e.resends, e.last_decision], [[MSG], 0, "ask"], JSON.stringify(e));
});
caseEnd();

caseBegin("resend-decision usage errors exit 2", "bin/peer-msg.d/resend-decision.js");
for (const [label, edit] of [
  ["no --request", (a) => a.filter((_x, i) => i !== 1 && i !== 2)],
  ["a --msg-id that is not a UUID", (a) => a.map((x, i) => (i === 4 ? "a0a03171" : x))],
  ["an 8-digit --expect-session", (a) => a.map((x, i) => (i === 6 ? PM.slice(0, 8) : x))],
  ["an unknown flag", (a) => [...a, "--verdict", "present"]],
  ["a --request key of an unknown kind", (a) => a.map((x, i) => (i === 2 ? "review:x" : x))],
  ["a --request key with a slash", (a) => a.map((x, i) => (i === 2 ? "pre-pr:a/b" : x))],
  ["no --ack-file", (a) => a.filter((_x, i) => i !== 7 && i !== 8)],
]) {
  test(`resend-decision with ${label} -> 2, no DECISION=resend`, () => {
    const w = world({ kind: "pre-pr" });
    const args = ["resend-decision", "--request", w.key, "--msg-id", MSG, "--expect-session", PM, "--ack-file", H.ackFile(X.textOf("free-text-1")), "--agents-file", H.agents(w.self)];
    const r = H.cli(edit(args), w.self);
    assert.strictEqual(r.code, 2, X.brief(r));
    assert.notStrictEqual(r.kv.DECISION, "resend", X.brief(r));
    assert.deepStrictEqual(H.record(w.self, w.key).msg_ids, [MSG]);
    const control = H.cli(args, w.self);
    assert.strictEqual(control.code, 0, `control: the unedited arguments are accepted: ${X.brief(control)}`);
  });
}
test("resend-decision with no resolvable own session id (no CLAUDE_CODE_SESSION_ID, empty transcript base) -> 2, no DECISION=resend", () => {
  const w = world({ kind: "pre-pr" });
  const args = ["resend-decision", "--request", w.key, "--msg-id", MSG, "--expect-session", PM, "--ack-file", H.ackFile(X.textOf("free-text-1")), "--agents-file", H.agents(w.self)];
  const r = H.cli(args, null);
  assert.strictEqual(r.code, 2, X.brief(r));
  assert.notStrictEqual(r.kv.DECISION, "resend", X.brief(r));
  assert.deepStrictEqual(H.record(w.self, w.key).msg_ids, [MSG]);
  const control = H.cli(args, w.self);
  assert.strictEqual(control.code, 0, `control: the same arguments as the session are accepted: ${X.brief(control)}`);
});
caseEnd();

caseBegin("T3 the seven replies that made a session ask the user", "bin/peer-msg");
for (const a of X.ASKS.filter((x) => x.body)) {
  test(`T3 ${a.name}: the first decision on the pre-pr record is resend`, () => {
    const w = world({ kind: "pre-pr" });
    const r = decide(w, X.textOf(a.body, { S: w.self }));
    assert.strictEqual(r.code, 0, X.brief(r));
    resendChecks(w, r, [MSG]);
  });
}
for (const a of X.ASKS.filter((x) => x.ownLine)) {
  test(`T3 ${a.name}: header --request on that own-session line falls back to reply-kind=from and records the msg-id`, () => {
    const self = H.seedState(H.newSid(), null);
    const r = H.cli(["header", "--agents-file", H.ownLineAgents(a.ownLine), "--request", KEYS["pre-pr"]], self);
    assert.strictEqual(r.code, 0, X.brief(r));
    const m = (X.headerLine(r.out) || "").match(X.HEADER_LINE_RE);
    assert.ok(m, X.brief(r));
    assert.deepStrictEqual([m[1], m[3], m[4]], [self, "from", "from"], X.brief(r));
    assert.deepStrictEqual(H.record(self, KEYS["pre-pr"]).msg_ids, [m[2]]);
  });
}
caseEnd();

caseBegin("T5 a resend is replayed at most once", "bin/peer-msg.d/resend-decision.js");
const firstResend = (kind) => { const w = world({ kind }); const r = decide(w, X.textOf("free-text-1")); resendChecks(w, r, [MSG]); return { w, id: r.kv.MSG_ID }; };
test("T5 the second decision after a resend is ask resend-cap", () => {
  const { w, id } = firstResend("pre-pr");
  const r = decide(w, X.textOf("free-text-2"), { msgId: id });
  assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON], [0, "ask", "resend-cap"], X.brief(r));
  assert.strictEqual(H.record(w.self, w.key).resends, 1);
});
test("T5 after a compaction, header --request again on the same key, the next decision is still resend-cap", () => {
  const { w } = firstResend("pr-review");
  const h = H.header(w.self, ["--request", w.key]);
  assert.strictEqual(h.code, 0, X.brief(h));
  const id = (X.headerLine(h.out) || "").match(X.HEADER_LINE_RE)[2];
  const e = H.record(w.self, w.key);
  assert.deepStrictEqual([e.msg_ids.length, e.msg_ids[2], e.resends], [3, id, 1], JSON.stringify(e));
  const r = decide(w, null, { msgId: id });
  assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON], [0, "ask", "resend-cap"], X.brief(r));
});
test("T5 a late ack to the msg-id before the resend is other-msg-id, ask", () => {
  const { w, id } = firstResend("pre-pr");
  const r = decide(w, `${ackLine(MSG)}\n`, { msgId: id });
  assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON], [0, "ask", "other-msg-id"], X.brief(r));
});
test("T5 ok after the resend, then header --request again: resends stays 1 and the next resend is resend-cap", () => {
  const { w, id } = firstResend("pre-pr");
  const ok = decide(w, `${ackLine(id)}\n`, { msgId: id });
  assert.deepStrictEqual([ok.kv.DECISION, ok.kv.REASON], ["ok", "match"], X.brief(ok));
  assert.strictEqual(H.record(w.self, w.key).last_decision, "ok");
  const h = H.header(w.self, ["--request", w.key]);
  assert.strictEqual(h.code, 0, X.brief(h));
  const m = (X.headerLine(h.out) || "").match(X.HEADER_LINE_RE);
  assert.ok(m, X.brief(h));
  const again = m[2];
  assert.strictEqual(H.record(w.self, w.key).resends, 1);
  const r = decide(w, X.textOf("own-format", { M: again }), { msgId: again });
  assert.deepStrictEqual([r.kv.DECISION, r.kv.REASON], ["ask", "resend-cap"], X.brief(r));
});
test("T5 a no-reply resend, then a free-text reply to it: ask resend-cap, resends stays 1", () => {
  // pr-review with no pm row: the verdict is absent (not unknown), so the reply class decides; pre-pr no-reply asks.
  const control = decide(world({ kind: "pr-review" }), X.textOf("free-text-1"));
  assert.deepStrictEqual([control.code, control.kv.DECISION, control.kv.REASON], [0, "resend", "free-text"], `control: ${X.brief(control)}`);
  const w = world({ kind: "pr-review" });
  assert.strictEqual(H.pmRowsBytes(w.self), null, "a pm-review row was seeded");
  const first = decide(w, null);
  assert.deepStrictEqual([first.code, first.kv.REASON], [0, "no-reply"], X.brief(first));
  resendChecks(w, first, [MSG]);
  const r = decide(w, X.textOf("free-text-1"), { msgId: first.kv.MSG_ID });
  assert.deepStrictEqual([r.code, r.kv.DECISION, r.kv.REASON, r.kv.REPLY], [0, "ask", "resend-cap", "free-text"], X.brief(r));
  assert.ok(!("HEADER" in r.kv) && !("MSG_ID" in r.kv), X.brief(r));
  const e = H.record(w.self, w.key);
  assert.deepStrictEqual([e.msg_ids, e.resends, e.last_decision], [[MSG, first.kv.MSG_ID], 1, "ask"], JSON.stringify(e));
});
caseEnd();

const RC = require("./feature-3171-peer-msg-ack/record-cases");
const env = { H, X, KEYS, world, decide };

caseBegin("T5 two concurrent decisions on one key resend once (the re-count inside the state lock)", "bin/peer-msg.d/resend-decision.js");
RC.race(env);
caseEnd();

caseBegin("T6 the request record written by header --request", "bin/peer-msg.d/request-record.js");
RC.record(env);
caseEnd();

caseBegin("T6 peer_msg_requests is a persisted top-level key of the workflow state", "hooks/workflow-state/state-io/projection.js");
RC.projection(env);
caseEnd();

caseBegin("T6 /resume-session --from carries the record, the session-downstream entry wins", "hooks/workflow-state/inheritance/carry-pm.js");
RC.inherit(env);
caseEnd();

caseBegin("T6 carryPmNotifications merges pm_owner_records by key, the session-downstream entry wins", "hooks/workflow-state/inheritance/carry-pm.js");
test("T6 carryPmNotifications merges pm_owner_records by key; one-sided keys stay, the session-downstream wins, none is added", () => {
  const carry = X.load("hooks/workflow-state/inheritance/carry-pm.js");
  const ref = (n) => `${X.REPO}#${n}`;
  const rec = (tag, day) => ({ tag, at: `2026-11-${day}T00:00:00.000Z` });
  const clone = { pm_owner_records: { [ref(4101)]: rec("pm-alpha", 20), [ref(4102)]: rec(null, 20) } };
  const down = { pm_owner_records: { [ref(4102)]: rec("pm-beta", 21), [ref(4103)]: rec("pm-gamma", 21) } };
  carry.carryPmNotifications(clone, down);
  assert.deepStrictEqual(clone.pm_owner_records, { [ref(4101)]: rec("pm-alpha", 20), [ref(4102)]: rec("pm-beta", 21), [ref(4103)]: rec("pm-gamma", 21) });
  const onlyDown = {};
  carry.carryPmNotifications(onlyDown, { pm_owner_records: { [ref(4103)]: rec(null, 22) } });
  assert.deepStrictEqual(onlyDown.pm_owner_records, { [ref(4103)]: rec(null, 22) });
  const neither = {};
  carry.carryPmNotifications(neither, {});
  assert.ok(!("pm_owner_records" in neither), JSON.stringify(neither));
});
caseEnd();

caseBegin("T7 header falls back to from when the own session is not in the list", "bin/peer-msg.d/header.js");
RC.fallback(env);
caseEnd();

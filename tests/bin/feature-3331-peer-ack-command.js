"use strict";
// tests/bin/feature-3331-peer-ack-command.js
// Tests: bin/lib/procedure-steps/lib/peer.js
// Tags: TL2, procedure-steps, peer-msg, pm-notify, pm-pre-pr-contact, scope:issue-specific, issue-3331
// #3331: bin/peer-msg prints ACK_COMMAND only for a header with --request, so a note to an online PM has none.
// TL3 gap (what this test does NOT catch):
// - a real ListAgents and SendMessage, and the header the real bin/peer-msg makes from them.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { S, M1, HEADER, HEADER_LINE, HEADER_RULES, makeProcedures, go, stop } = require("./feature-3331-procedure-steps/world");
const F = require("./feature-3331-procedure-steps/fixtures");
const { PPC, contact } = require("./feature-3331-procedure-steps/table");

const P = makeProcedures();
after(P.W.cleanup);

const headerRule = (o) => ({ [S.peerMsg]: [{ match: "^header", ...o }] });
const settled = (how) => go("note", { cmds: [`bin/pm-notify settle --id note-1 --result ${how} `, "bin/pm-notify next "] });
const NOTED = [["start", {}, go("note", { cmds: ["bin/pm-notify next "] })], ["note", { input: F.note() }, go("peer")]];
const notify = (steps, cli) => P.walk("pm-notify", [...NOTED, ...steps], { cli });
const headerCalls = () => P.calls(S.peerMsg).filter((c) => c.argv[0] === "header").map((c) => c.argv);

// A head that names no message, whatever else is printed with it.
const BROKEN = {
  "no header line": HEADER.replace(/^\[peer-msg v1\].*\n/, ""),
  "a header line without a msg-id": HEADER.replace(/ msg-id=\S+/, ""),
};

caseBegin("note-reaches-an-online-pm-without-ack-command", "bin/lib/procedure-steps/lib/peer.js");
test("a header made without --request goes on to the send and to the wait for the answer", () => {
  const cli = { [S.peerMsg]: HEADER_RULES };
  const r = notify([["peer", { input: F.LIST }, go("sent", { has: ["DESTINATION=peer-1", M1], not: ["ACK_COMMAND"] })]], cli);
  assert.equal(headerCalls().length, 1, r.show);
  assert.ok(!headerCalls()[0].includes("--request"), "a note is not a request");
  P.walk("pm-notify", [["sent", { result: "ok" }, go("ack", { cmds: F.wait(60) })]], { cli, sid: r.sid });
});
caseEnd();

caseBegin("a-note-without-a-header-or-message-id-is-not-sent", "bin/lib/procedure-steps/lib/peer.js");
for (const [label, stdout] of Object.entries(BROKEN)) {
  test(`${label}: the note is settled as offline`, () => {
    for (const out of [stdout, stdout.replace(/^ACK_COMMAND=.*\n/m, "")]) notify([["peer", { input: F.LIST }, settled("offline")]], headerRule({ stdout: out }));
  });
}
test("a header command that fails is settled as offline, whatever it printed", () => {
  notify([["peer", { input: F.LIST }, settled("offline")]], headerRule({ stdout: HEADER, exit: 1 }));
});
caseEnd();

caseBegin("a-request-needs-its-ack-command", "bin/lib/procedure-steps/lib/peer.js");
const request = (want, over) => P.walk(PPC, [contact("pre-pr"), ["peer", { input: F.LIST }, want]], { cli: over });
test("a header with --request is sent together with its ACK_COMMAND", () => {
  request(go("sent", { has: ["DESTINATION=peer-1", M1, HEADER.split("\n")[1]] }), { [S.peerMsg]: HEADER_RULES });
  assert.ok(headerCalls()[0].includes("--request"));
});
test("a header with --request but no ACK_COMMAND stops the contact", () => {
  request(stop({ not: ["DESTINATION=peer-1"] }), headerRule({ stdout: HEADER_LINE }));
  assert.ok(headerCalls()[0].includes("--request"));
});
for (const [label, stdout] of Object.entries(BROKEN)) {
  test(`${label}: the request stops`, () => request(stop({ not: ["DESTINATION=peer-1"] }), headerRule({ stdout })));
}
caseEnd();

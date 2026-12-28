"use strict";
// tests/hooks/feature-3329-dialog-check.js
// Tests: hooks/lib/filing-dialog-check.js, hooks/pre-tool-use-askuser-jev.js
// Tags: TL2, hooks, pretooluse, askuserquestion, finding-approval, dialog-check, deny, fail-open, table-driven, scope:issue-specific, pwsh-not-required
// #3329, #3159: PreToolUse compares an approval dialog with the record its script issued and sends a
// rewritten one back before the user sees it. Every other dialog passes, and so does a failed check.
// TL3 gap: a real session resending the payload after a deny (tests/hooks/TL3-hook-finding-approval-answer.sh).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const W = require("./feature-3329-filing/world");
const J = require("./feature-2461-jev/fixture");
const jevRoot = require("node:path").join(W.SCRATCH, "jev");
const mock = J.startMock(jevRoot);
const askWithJev = require("./feature-2764-askuser-jev/fixture").makeAsk(jevRoot, mock);
after(() => { mock.stop(); W.cleanup(); restore(); });

const ALPHA = W.item("Alpha finding");
const BETA = W.item("Beta finding");
const GAMMA = W.item("Gamma finding");
const DELTA = W.item("Delta finding");
const ENTRIES = {
  confirm: () => W.confirmGate("Alpha finding"),
  blocking: () => W.blockingFile("Alpha finding"),
  final: () => W.finalList([ALPHA, BETA, GAMMA, DELTA], 2),
};
const NO_SOURCE = { metadata: undefined };

// reasonOf(r) — the deny reason, or null when the hook lets the dialog through.
function reasonOf(r) {
  assert.strictEqual(r.status, 0, `exit 0 (${r.stderr.slice(0, 300)})`);
  if (r.stdout.trim() === "") return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.strictEqual(out.hookEventName, "PreToolUse");
  assert.strictEqual(out.permissionDecision, "deny", r.stdout.slice(0, 300));
  return out.permissionDecisionReason;
}
// payloadIn(text) — the first JSON object holding `questions` found in the text, or null.
function payloadIn(text) {
  for (let from = text.indexOf("{"); from !== -1; from = text.indexOf("{", from + 1)) {
    for (let to = text.lastIndexOf("}"); to > from; to = text.lastIndexOf("}", to - 1)) {
      try {
        const o = JSON.parse(text.slice(from, to + 1));
        if (Array.isArray(o.questions)) return o;
      } catch { /* not this span */ }
    }
  }
  return null;
}
// send(entry, over, {issued, gates}) — PreToolUse of the entry's payload changed by `over`.
function send(entry, over, { issued = entry, gates } = {}) {
  const sid = W.newSid();
  if (issued) W.issue(sid, issued);
  const id = W.newToolUseId();
  return { sid, id, entry, over, reason: reasonOf(W.pre(sid, id, entry, over, gates)) };
}
function denied(s, name) {
  assert.ok(s.reason !== null, `${name}: denied`);
  assert.deepStrictEqual(W.rows(s.sid, "pending"), [], `${name}: a denied dialog leaves no pending row`);
}
function passed(s, name, pending) {
  assert.strictEqual(s.reason, null, `${name}: reaches the user`);
  assert.deepStrictEqual(W.rows(s.sid, "pending").map((p) => p.tool_use_id), pending ? [s.id] : [], `${name}: pending rows`);
}
// edited(entry, change) — the questions of the entry after change(questions).
function edited(entry, change) {
  const questions = structuredClone(entry.questions);
  return { questions: change(questions) || questions };
}

caseBegin("missing-source-denied", "hooks/lib/filing-dialog-check.js");
for (const [name, make] of Object.entries(ENTRIES)) {
  test(`missing-source-denied: ${name}`, () => {
    for (const [what, over] of [["no metadata", NO_SOURCE], ["no source", { metadata: {} }], ["another id", { metadata: { source: "run-tests.calibrate" } }]]) {
      denied(send(make(), over), what);
    }
    denied(send(make(), { ...NO_SOURCE, ...edited(make(), (qs) => { qs[0].question = ` ${qs[0].question} \n`; }) }), "no metadata and other spaces");
  });
}
test("a denied dialog leaves the earlier approval usable", () => {
  const sid = W.newSid();
  W.prompt(sid, "/issue-create");
  const entry = ENTRIES.confirm();
  W.issue(sid, entry);
  assert.ok(reasonOf(W.pre(sid, W.newToolUseId(), entry, NO_SOURCE)) !== null, "denied");
  assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle("Alpha finding")), ["typed-command"]);
});
caseEnd();

caseBegin("rewritten-dialog-denied", "hooks/lib/filing-dialog-check.js");
const REWRITES = [
  ["question text", (qs) => { qs[0].question = "Shall we go on?"; }],
  ["label", (qs) => { qs[0].options[0].label = "Yes"; }],
  ["key tag added to the label", (qs) => { qs[0].options[0].label += " [k:0a1b2c3d]"; }],
  ["description", (qs) => { qs[0].options[0].description = "Recommended"; }],
  ["multiSelect", (qs) => { qs[0].multiSelect = !qs[0].multiSelect; }],
  ["option order", (qs) => { qs[0].options.reverse(); }],
  ["option added", (qs) => { qs[0].options.push({ label: "Later", description: "Decide later" }); }],
  ["option removed", (qs) => { qs[0].options.pop(); }],
  ["question added", (qs) => { qs.push(structuredClone(qs[0])); }],
];
for (const [name, make] of Object.entries(ENTRIES)) {
  test(`with its id, any rewritten part is denied: ${name}`, () => {
    for (const [what, change] of REWRITES) denied(send(make(), edited(make(), change)), what);
  });
}
test("the order of the questions and a dropped question are compared too", () => {
  denied(send(ENTRIES.final(), edited(ENTRIES.final(), (qs) => qs.reverse())), "question order");
  denied(send(ENTRIES.final(), edited(ENTRIES.final(), (qs) => qs.slice(0, 1))), "question dropped");
});
test("an approval id with no usable issued record is denied", () => {
  for (const [name, make] of Object.entries(ENTRIES)) {
    denied(send(make(), {}, { issued: null }), `${name}: nothing issued`);
    const old = { ...make(), at: new Date(Date.now() - 3 * 3600 * 1000).toISOString() };
    denied(send(make(), {}, { issued: old }), `${name}: issued three hours ago`);
  }
  denied(send(ENTRIES.confirm(), {}, { issued: ENTRIES.blocking() }), "issued for another dialog");
});
test("with Jev on, an approval dialog no script issued is denied before Jev is asked", () => {
  for (const [name, source] of [["confirm", W.CONFIRM], ["final", W.FINAL], ["blocking", W.BLOCKING]]) {
    mock.conv(0.02, { q0o1: 0.97 });
    const r = askWithJev(`denied-${name}`, { source });
    assert.strictEqual(r.q, 0, source);
    assert.strictEqual(r.out && r.out.permissionDecision, "deny", `${source}: ${r.o.stdout.slice(0, 300)}`);
  }
});
caseEnd();

caseBegin("dialogs-that-pass", "hooks/pre-tool-use-askuser-jev.js");
test("the script output, other spaces and another header pass with one pending row", () => {
  const spaces = (qs) => {
    for (const q of qs) {
      q.question = `  ${q.question.replace(/ /g, "  ")}\n`;
      for (const o of q.options) { o.label = ` ${o.label.replace(/ /g, "\t ")} `; o.description = `${o.description}  `; }
    }
  };
  for (const [name, make] of Object.entries(ENTRIES)) {
    denied(send(make(), NO_SOURCE), `${name}: premise, the check is on`);
    passed(send(make(), {}), `${name}: unchanged`, true);
    passed(send(make(), edited(make(), spaces)), `${name}: spaces`, true);
    passed(send(make(), edited(make(), (qs) => { qs[0].header = "Other"; })), `${name}: header`, true);
  }
});
test("an older issued record of the same dialog still matches", () => {
  const sid = W.newSid();
  const first = W.confirmGate("Alpha finding");
  W.issue(sid, first);
  W.issue(sid, W.confirmGate("Beta finding"));
  const id = W.newToolUseId();
  assert.strictEqual(reasonOf(W.pre(sid, id, first)), null);
  assert.deepStrictEqual(W.rows(sid, "pending").map((p) => p.issued.shown[0].title), ["Alpha finding"]);
});
test("of nine recent issued records, the eighth newest matches and the ninth does not", () => {
  const entries = Array.from({ length: 9 }, (_, i) => ({ ...W.confirmGate(`Finding number ${i + 1}`), at: new Date(Date.now() - (9 - i) * 60000).toISOString() }));
  const sendTo = (entry) => {
    const sid = W.newSid();
    for (const e of entries) W.issue(sid, e);
    const id = W.newToolUseId();
    return { sid, id, reason: reasonOf(W.pre(sid, id, entry)) };
  };
  passed(sendTo(entries[1]), "eighth newest", true);
  denied(sendTo(entries[0]), "ninth newest");
});
test("a dialog with no approval id that matches no issued record is left alone", () => {
  const other = { questions: [{ question: "Which format?", header: "Pick", multiSelect: false, options: [{ label: "A", description: "a" }, { label: "B", description: "b" }] }] };
  denied(send(ENTRIES.confirm(), NO_SOURCE), "premise: the check is on");
  for (const issued of [null, ENTRIES.confirm()]) {
    for (const meta of [NO_SOURCE, { metadata: {} }, { metadata: { source: "demo.unknown-dialog" } }]) {
      passed(send(ENTRIES.confirm(), { ...other, ...meta }, { issued }), JSON.stringify(meta), false);
    }
  }
});
test("source-and-text-both-changed-records-nothing: it passes, and its answer approves nothing", () => {
  const entry = ENTRIES.confirm();
  const over = { ...NO_SOURCE, ...edited(entry, (qs) => { qs[0].question = "File it now?"; }) };
  denied(send(entry, NO_SOURCE), "premise: the check is on");
  const s = send(entry, over);
  passed(s, "both changed", false);
  const r = W.post(s.sid, s.id, entry, { "File it now?": "File it" }, { over });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  assert.deepStrictEqual(W.recordsOf(s.sid), []);
  assert.deepStrictEqual(W.usable(s.sid, W.claimTitle("Alpha finding")), []);
});
caseEnd();

caseBegin("failed-check-passes", "hooks/pre-tool-use-askuser-jev.js");
test("an exception inside the check lets the dialog through and leaves no pending row", () => {
  const label = edited(ENTRIES.confirm(), (qs) => { qs[0].options[0].label = "Yes"; });
  for (const [what, over] of [["unchanged", {}], ["no source", NO_SOURCE], ["rewritten", label]]) {
    if (what !== "unchanged") denied(send(ENTRIES.confirm(), over), `${what}: premise, denied when the check works`);
    passed(send(ENTRIES.confirm(), over, { gates: [W.gate("read", "before", W.ISSUED, { fail: "EIO" })] }), what, false);
  }
});
caseEnd();

caseBegin("deny-reason", "hooks/lib/filing-dialog-check.js");
test("the reason names the script and the way out, and carries the issued payload", () => {
  const scripts = { confirm: "filing-approval-dialog", blocking: "filing-approval-dialog", final: "worktree-notes-triage" };
  for (const [name, make] of Object.entries(ENTRIES)) {
    const entry = make();
    const s = send(entry, NO_SOURCE);
    denied(s, name);
    assert.ok(s.reason.includes("/issue-create"), `${name}: the way out (${s.reason})`);
    assert.ok(s.reason.includes(scripts[name]), `${name}: the script (${s.reason})`);
    assert.deepStrictEqual(payloadIn(s.reason), W.payloadOf(entry), `${name}: the payload`);
  }
});
test("with nothing issued, the reason still names the script and the way out", () => {
  const s = send(ENTRIES.confirm(), {}, { issued: null });
  denied(s, "nothing issued");
  assert.ok(s.reason.includes("/issue-create") && s.reason.includes("filing-approval-dialog"), s.reason);
  assert.strictEqual(payloadIn(s.reason), null, "no payload to offer");
});
test("resending the payload of the reason passes the check", () => {
  const sid = W.newSid();
  const entry = ENTRIES.final();
  W.issue(sid, entry);
  const reason = reasonOf(W.pre(sid, W.newToolUseId(), entry, NO_SOURCE));
  assert.ok(reason !== null, "denied");
  assert.strictEqual(reasonOf(W.pre(sid, W.newToolUseId(), entry, payloadIn(reason))), null);
  assert.strictEqual(W.rows(sid, "pending").length, 1);
});
caseEnd();

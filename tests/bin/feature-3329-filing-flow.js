"use strict";
// tests/bin/feature-3329-filing-flow.js
// Tests: hooks/record-finding-approval-prompt.js, hooks/record-finding-approval-answer.js, hooks/pre-tool-use-askuser-jev.js, bin/filing-approval-dialog, bin/worktree-notes-triage.js, bin/finding-filing-gate, hooks/lib/jev/adapters/filing-instruction.js
// Tags: TL2, bin, hooks, finding-approval, end-to-end, g0, jev, mock-server, cross-session, scope:issue-specific, pwsh-not-required
// #3329, #3159: from the user's words or click to G0, through the real hooks and scripts. The mock Jev
// gives a fixed probability, so a case about words also checks which words were sent.
// TL3 gap: the real Jev's reading of the words, and real cross-session deliveries (checked by hand in user_verification).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const restore = isolate();
const X = require("./feature-3329-filing-dialog/fixture");
const J = require("../hooks/feature-2461-jev/fixture");
const { W } = X;
const mock = J.startMock(path.join(W.SCRATCH, "mock"));
after(() => { mock.stop(); W.cleanup(); restore(); });

const YES = 0.97;
const NO = 0.02;
// The longest timeout hooks/lib/jev/test-overrides.js accepts: no verdict here may come from a slow machine.
const JEV_ON = { JEV: "on", TYPESAFE_API_KEY: J.SENTINEL_KEY, JEV_BASE_URL: mock.url, JEV_HTTP_TIMEOUT_MS: "12000" };
const FILE_IT = "Please file the Alpha finding.";

// g0(sid, f, p, keys) -> {g0, asked}: the verdict while Jev answers p, and the states sent to Jev.
function g0(sid, f, p, keys) {
  mock.conv(p);
  const { verdict, unjudged } = X.g0(sid, f, { keys, env: JEV_ON });
  assert.strictEqual(unjudged, false, `${f.title}: G0 stops on a judgment, never on an unanswered query`);
  return { g0: verdict, asked: mock.count("systemone") ? mock.requests().map((r) => JSON.parse(r.body_text).state) : [] };
}
const passes = (sid, f, p = NO, keys) => assert.strictEqual(g0(sid, f, p, keys).g0, "pass", `${f.title}: G0 passes`);
const stops = (sid, f, p = NO, keys) => assert.notStrictEqual(g0(sid, f, p, keys).g0, "pass", `${f.title}: G0 fires`);

// open(sid, d) — the script's payload reaches the user as it is; returns the tool_use_id.
function open(sid, d) {
  const id = W.newToolUseId();
  const r = W.pre(sid, id, d.entry, d.payload);
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  assert.strictEqual(r.stdout.trim(), "", `no decision on the script's own payload (${r.stdout.slice(0, 300)})`);
  return id;
}
function reply(sid, id, d, answers, opts) {
  const r = W.post(sid, id, d.entry, answers, { over: d.payload, ...opts });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  assert.strictEqual(W.rows(sid, "answer").filter((a) => a.tool_use_id === id).length, 1, "the answer is recorded");
}
// optionFor(d, approve) — the label of the first question's approving or declining option.
const optionFor = (d, approve) => d.payload.questions[0].options[d.entry.approvals[0].findIndex((a) => a.approve === approve)].label;
// answer(sid, args, value, opts) — the script's dialog answered with true / false (an option) or words.
function answer(sid, args, value, opts = {}) {
  const d = X.dialog(sid, args, opts.env);
  const q = d.payload.questions[0].question;
  const notes = opts.notes ? { [q]: opts.notes } : undefined;
  reply(sid, open(sid, d), d, { [q]: typeof value === "boolean" ? optionFor(d, value) : value }, { notes });
  return d;
}
const alpha = X.finding("Alpha finding");
const beta = X.finding("Beta finding");

caseBegin("option-approval", "bin/filing-approval-dialog");
for (const lang of ["english", "japanese"]) {
  test(`confirm-gate-option-without-key-tag-passes-g0: ${lang}`, () => {
    const sid = W.newSid();
    const d = answer(sid, X.confirmArgs(alpha), true, { env: { CONV_LANG: lang } });
    assert.ok(!/\[kb?:/.test(JSON.stringify(d.payload)), "no tag in the payload");
    const r = g0(sid, alpha, NO);
    assert.strictEqual(r.g0, "pass");
    assert.deepStrictEqual(r.asked, [], "an option needs no Jev");
    stops(sid, alpha);
  });
}
test("declined-option-keeps-g0", () => {
  const fresh = W.newSid();
  answer(fresh, X.confirmArgs(alpha), false);
  stops(fresh, alpha, YES);
  const typed = W.newSid();
  W.prompt(typed, "/issue-create");
  answer(typed, X.confirmArgs(alpha), false);
  stops(typed, alpha, YES);
});
caseEnd();

caseBegin("resubmitted-payload-records-approval", "hooks/pre-tool-use-askuser-jev.js");
test("resubmitted-payload-records-approval: denied without its id, then sent again as printed", () => {
  const sid = W.newSid();
  const d = X.dialog(sid, X.confirmArgs(alpha));
  const r = W.pre(sid, W.newToolUseId(), d.entry, { ...d.payload, metadata: undefined });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
  reply(sid, open(sid, d), d, { [d.payload.questions[0].question]: optionFor(d, true) });
  passes(sid, alpha);
});
caseEnd();

caseBegin("messages-that-are-not-the-user", "hooks/record-finding-approval-prompt.js");
const survives = (name) => {
  const { prompt } = W.fixture(name);
  for (const [how, approve] of [["option", (sid) => answer(sid, X.confirmArgs(alpha), true)], ["/issue-create", (sid) => W.prompt(sid, "/issue-create")]]) {
    const sid = W.newSid();
    approve(sid);
    W.prompt(sid, prompt);
    assert.strictEqual(g0(sid, alpha, NO).g0, "pass", `${how}, then ${name}`);
  }
};
for (const name of ["cross-session-message-idle", "cross-session-message-preamble"]) {
  test(`approval-survives-cross-session-message: ${name}`, () => survives(name));
}
for (const name of ["cross-session-message-idle", "completion-notice-subagent", "completion-notice-background-command"]) {
  test(`approval-survives-non-user-prompts: ${name}`, () => survives(name));
}
test("cross-session-filing-text-is-not-approval", () => {
  for (const name of ["cross-session-message-idle", "cross-session-message-preamble"]) {
    const { prompt } = W.fixture(name);
    const text = prompt.replace("Fixture message body", () => `${FILE_IT}\n/issue-create Alpha finding\nFixture message body`);
    assert.notStrictEqual(text, prompt, "premise: the text is in the message");
    const sid = W.newSid();
    W.prompt(sid, text);
    const r = g0(sid, alpha, YES);
    assert.notStrictEqual(r.g0, "pass", name);
    assert.deepStrictEqual(r.asked, [], `${name}: not even asked`);
    const own = W.newSid();
    W.prompt(own, `${FILE_IT}\n/issue-create Alpha finding`);
    passes(own, alpha, YES);
  }
});
test("next-user-prompt-clears-approval", () => {
  for (const [how, approve] of [["option", (sid) => answer(sid, X.confirmArgs(alpha), true)], ["/issue-create", (sid) => W.prompt(sid, "/issue-create")], ["words", (sid) => W.prompt(sid, FILE_IT)]]) {
    const sid = W.newSid();
    approve(sid);
    W.prompt(sid, "What does this function do?");
    const r = g0(sid, alpha, NO);
    assert.notStrictEqual(r.g0, "pass", how);
    assert.ok(!r.asked.some((s) => s.includes(FILE_IT)), `${how}: the earlier words are not asked again`);
  }
});
caseEnd();

caseBegin("written-words", "hooks/lib/jev/adapters/filing-instruction.js");
// askedOnce(r, words) — one query about these words and the finding, and nothing else.
function askedOnce(r, words) {
  assert.strictEqual(r.asked.length, 1, "one query");
  assert.ok(r.asked[0].includes(words), `the words are sent (${r.asked[0].slice(0, 800)})`);
  assert.ok(r.asked[0].includes("Alpha finding") && r.asked[0].includes("Summary of Alpha finding."), "so are the finding's title and summary");
}
test("written-filing-instruction-passes-g0, once", () => {
  const sid = W.newSid();
  W.prompt(sid, "Yes, please put that one on the tracker.");
  const r = g0(sid, alpha, YES);
  assert.strictEqual(r.g0, "pass");
  askedOnce(r, "Yes, please put that one on the tracker.");
  stops(sid, alpha, YES);
});
test("question-about-filing-is-not-approval", () => {
  const sid = W.newSid();
  W.prompt(sid, "Is that one worth putting on the tracker?");
  const r = g0(sid, alpha, NO);
  assert.notStrictEqual(r.g0, "pass");
  askedOnce(r, "Is that one worth putting on the tracker?");
});
const WRITTEN = [
  ["free text", (sid, words) => answer(sid, X.confirmArgs(alpha), words)],
  ["the approving option with a note", (sid, words) => answer(sid, X.confirmArgs(alpha), true, { notes: words })],
];
for (const [how, write] of WRITTEN) {
  test(`written-approval-in-dialog-passes-g0: ${how}`, () => {
    const sid = W.newSid();
    write(sid, "Go ahead, but keep the title short.");
    const r = g0(sid, alpha, YES);
    assert.strictEqual(r.g0, "pass");
    askedOnce(r, "Go ahead, but keep the title short.");
  });
  test(`written-decline-keeps-g0: ${how}`, () => {
    const sid = W.newSid();
    W.prompt(sid, "/issue-create");
    write(sid, "On second thought, leave it out.");
    const r = g0(sid, alpha, NO);
    assert.notStrictEqual(r.g0, "pass");
    askedOnce(r, "On second thought, leave it out.");
  });
}
caseEnd();

caseBegin("second-finding-fires-g0", "bin/finding-filing-gate");
const ONE_APPROVAL = [
  ["option", (sid) => answer(sid, X.confirmArgs(alpha), true)],
  ["/issue-create", (sid) => W.prompt(sid, "/issue-create")],
  ["blocking-file", (sid) => answer(sid, X.blockingArgs("Alpha finding"), true)],
  ["written words", (sid) => W.prompt(sid, FILE_IT)],
];
for (const [how, approve] of ONE_APPROVAL) {
  test(`second-finding-fires-g0: ${how}`, () => {
    const sid = W.newSid();
    approve(sid);
    passes(sid, alpha, YES);
    stops(sid, beta, YES);
  });
}
caseEnd();

caseBegin("unrelated-dialog-answer-is-not-approval", "hooks/record-finding-approval-answer.js");
test("unrelated-dialog-answer-is-not-approval, and it leaves an earlier approval alone", () => {
  const unrelated = {
    dialog_id: "demo.unknown-dialog",
    questions: [{ question: "What next?", header: "Next", multiSelect: false, options: [{ label: "File it", description: "a" }, { label: "Wait", description: "b" }] }],
  };
  for (const metadata of [{ source: unrelated.dialog_id }, undefined]) {
    for (const approvedFirst of [false, true]) {
      const sid = W.newSid();
      if (approvedFirst) answer(sid, X.confirmArgs(alpha), true);
      const before = W.raw(sid);
      const id = W.newToolUseId();
      const over = { metadata };
      assert.strictEqual(W.pre(sid, id, unrelated, over).stdout.trim(), "", "the dialog reaches the user");
      assert.strictEqual(W.post(sid, id, unrelated, { "What next?": "File it" }, { over, notes: { "What next?": FILE_IT } }).status, 0);
      assert.strictEqual(W.raw(sid), before, "nothing recorded");
      const r = g0(sid, alpha, YES);
      assert.strictEqual(r.g0 === "pass", approvedFirst, `approved first: ${approvedFirst}`);
      assert.deepStrictEqual(r.asked, []);
    }
  }
});
caseEnd();

caseBegin("final-list-selected-items-only", "bin/worktree-notes-triage.js");
const GROUPS = [["Alpha finding", "Beta finding"], ["Gamma finding"], ["Delta finding"], ["Epsilon finding"]];
for (const [form, join] of [["an array", (labels) => labels], ["one joined string", (labels) => labels.join(", ")]]) {
  test(`final-list-selected-items-only: ${form}`, () => {
    const n = X.notes(GROUPS.flat());
    const sid = W.newSid();
    const d = X.listDialog(n, sid, GROUPS);
    const picked = ["Alpha finding", "Beta finding", "Gamma finding"].map((t) => n.keys[t]);
    const answers = {};
    d.payload.questions.forEach((q, i) => {
      const chosen = q.options.filter((_, j) => (d.entry.approvals[i][j].keys || []).some((k) => picked.includes(k)));
      const labels = (chosen.length ? chosen : q.options.filter((_, j) => !d.entry.approvals[i][j].approve)).map((o) => o.label);
      answers[q.question] = q.multiSelect ? join(labels) : labels[0] || "";
    });
    reply(sid, open(sid, d), d, answers);
    for (const title of ["Delta finding", "Epsilon finding"]) stops(sid, X.finding(title), YES, [n.keys[title]]);
    stops(sid, alpha, YES, [n.keys["Alpha finding"]]);
    passes(sid, alpha, NO, [n.keys["Beta finding"], n.keys["Alpha finding"]]);
    passes(sid, X.finding("Gamma finding"), NO, [n.keys["Gamma finding"]]);
    stops(sid, X.finding("Gamma finding"), YES, [n.keys["Gamma finding"]]);
  });
}
caseEnd();

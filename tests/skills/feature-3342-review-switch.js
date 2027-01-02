"use strict";
// tests/skills/feature-3342-review-switch.js
// Tests: skills/issue-create/scripts/issue-create-driver/issue-review.js, skills/issue-create/scripts/issue-create-driver/review-pm.js, skills/issue-create/scripts/issue-create-driver/unreviewed.js
// Tags: TL2, issue-create, skill-driver, directive-output, pm-session, peer-msg, filing-approval, scope:issue-specific, issue-3342
// #3342: who answers the review of /issue-create, and what follows when nobody does.
// TL3 gap (what this test does NOT catch):
// - A live Agent call of issue-create-reviewer that reads the material and writes a valid reply.
// - A live PM session reading the message, writing the reply file and sending the ack line back.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const H = require("./feature-3331-drivers/harness");
const { makeIcWorld } = require("./feature-3331-issue-create-driver/world");

const T = makeIcWorld({ peers: true });
after(T.cleanup);
const steps = require("./feature-3342-review-switch/steps")(T);
const { LIST, exchange, surveyedFor, toSend, toWait, withPm, guardOf, answers, assertUnreviewed } = steps;
const C = require("./feature-3342-review-switch/pm-contact")(T, steps);

const { PM } = T.pm;
const INVALID = { review: { status: "invalid", detail: "the verdict is not in the list" } };
const settled = () => T.review.calls().at(-1);
const switched = () => T.all(settled(), "--switched");
const decisions = () => T.record.calls().map((a) => a.slice(1, 4));

caseBegin("pm-answers-the-review", "skills/issue-create/scripts/issue-create-driver/review-pm.js");
C.pmAnswers();
caseEnd();
caseBegin("several-pms-are-the-users-choice", "skills/issue-create/scripts/issue-create-driver/review-pm.js");
C.severalPms();
caseEnd();
caseBegin("an-unclear-address-is-probed-once", "skills/issue-create/scripts/issue-create-driver/review-pm.js");
C.probes();
caseEnd();

// Each way a PM review can fail; the finding goes to the Anthropic reviewer without a question. The number is
// how often the answer ends the wait: once when one was open.
const SWITCHES = [
  ["the lookup of the PM failed", 0, (f) => {
    T.pm.answer({ dest: "failed", reason: "lookup failed" });
    return surveyedFor(f);
  }],
  ["the list of agents could not be written", 0, (f) => {
    surveyedFor(f);
    return T.at(f, "review-pm", "failed");
  }],
  ["the PM is not running", 0, (f) => {
    T.peer.gone();
    return toSend(f);
  }],
  ["the message could not be sent", 0, (f) => {
    toSend(f);
    return T.at(f, "review-sent", "failed");
  }],
  ["the PM did not answer in time", 1, (f) => {
    toWait(f);
    return T.at(f, "review-reply", "timeout");
  }],
  ["the reply of the PM did not pass the check", 1, (f) => {
    toWait(f);
    return answers(f);
  }],
];

caseBegin("every-pm-failure-switches-to-the-agent", "skills/issue-create/scripts/issue-create-driver/issue-review.js");
for (const [label, ends, until] of SWITCHES) {
  test(`${label}: the Anthropic reviewer answers instead, and the user is told`, () => {
    const f = withPm({ pmFinal: INVALID });
    const r = until(f);
    assert.ok(/^NOTICE=./m.test(r.out), `the switch is silent: ${r.show}`);
    assert.strictEqual(guardOf(r)[1], ends, r.show);
    assert.strictEqual(T.exchangeFiles(f).length, 1, "the files of the first request are gone");
    T.assertDispatch(T.reviewed(r, f), f, "none");
    const args = settled();
    assert.deepStrictEqual([T.opt(args, "--reviewer-kind"), T.opt(args, "--model"), T.opt(args, "--pm-id")], ["anthropic", "opus", undefined]);
    assert.ok(switched().length === 1 && switched()[0].trim(), "the record says why the PM review was given up");
  });
}
test("without a PM in charge, and in a PM session, the agent reviews and nothing was switched", () => {
  for (const dest of ["none", "skip"]) {
    const f = T.fixture();
    T.pm.answer({ dest });
    T.assertDispatch(T.reviewed(surveyedFor(f), f), f, "none");
    assert.deepStrictEqual(switched(), [], dest);
  }
});
test("what the PM writes after the switch is never read", () => {
  const f = withPm({ pmFinal: { verdict: "sub-of", target: 9 } });
  toWait(f);
  const late = exchange(f).reply;
  const prompt = T.askedAgent(T.at(f, "review-reply", "timeout"));
  assert.notStrictEqual(H.norm(prompt.reply_path), H.norm(late), "the agent gets a request of its own");
  fs.writeFileSync(late, "{}");
  H.assertHalt(T.at(f, "review-reply", "received", T.peer.ack()), "blocked");
  assert.deepStrictEqual(T.review.calls(), [], "the late reply changed nothing");
  fs.writeFileSync(prompt.reply_path, "{}");
  T.assertDispatch(T.at(f, "review-agent", "done"), f, "none");
  assert.strictEqual(H.norm(T.opt(settled(), "--reply")), H.norm(prompt.reply_path));
});
caseEnd();

caseBegin("the-agent-runs-on-another-model", "skills/issue-create/scripts/issue-create-driver/issue-review.js");
test("the reviewer's model is sonnet only for a session that is known to run opus", () => {
  const says = (model) => `${JSON.stringify({ type: "assistant", message: { role: "assistant", model, content: [] } })}\n`;
  const dir = path.join(T.tmp, "transcripts", "fixture-project");
  fs.mkdirSync(dir, { recursive: true });
  for (const [model, family, reviewer] of [["claude-opus-4-8", "opus", "sonnet"], ["claude-sonnet-5", "sonnet", "opus"], [null, "unknown", "opus"]]) {
    const f = T.fixture();
    if (model) fs.writeFileSync(path.join(dir, `${f.sid}.jsonl`), says(model));
    const prompt = T.askedAgent(surveyedFor(f), reviewer);
    fs.writeFileSync(prompt.reply_path, "{}");
    T.assertDispatch(T.at(f, "review-agent", "done"), f, "none");
    const got = ["--model", "--session-model", "--session-model-source"].map((k) => T.opt(settled(), k));
    assert.deepStrictEqual(got, [reviewer, family, model ? "transcript" : "unknown"]);
  }
});
caseEnd();

// Each way the Anthropic review can fail as well, with the number of requests it takes.
const UNREVIEWED = [
  ["the agent failed", 1, (f) => {
    T.askedAgent(surveyedFor(f));
    return T.at(f, "review-agent", "failed");
  }],
  ["the agent wrote no reply", 1, (f) => {
    T.askedAgent(surveyedFor(f));
    return T.at(f, "review-agent", "done");
  }],
  ["the reply of the agent did not pass the check", 1, (f) => T.reviewed(surveyedFor(f), f)],
  ["neither the PM nor the agent gave a valid reply", 2, (f) => {
    T.pm.found();
    toWait(f);
    return T.reviewed(answers(f), f);
  }],
  ["the material could not be written", 1, (f) => {
    T.review.failRequest();
    return surveyedFor(f);
  }],
];

caseBegin("no-review-asks-the-user-once", "skills/issue-create/scripts/issue-create-driver/unreviewed.js");
for (const [label, requests, until] of UNREVIEWED) {
  test(`${label}: the user is asked about an unreviewed filing, also for a HIGH finding`, () => {
    const f = T.fixture({ req: { severity: "high" } });
    T.stage(f, { final: INVALID, pmFinal: INVALID, gate: "no+defer: yes" });
    assertUnreviewed(until(f), f);
    assert.deepStrictEqual(T.exchangeFiles(f), []);
    assert.strictEqual(T.review.requests().length, requests, "the agent is launched once");
  });
}
function asked() {
  const f = T.fixture();
  T.stage(f, { final: INVALID, gate: "G0" });
  assertUnreviewed(T.reviewed(surveyedFor(f), f), f);
  return f;
}
test("the approval is recorded as asked for G4 and files at once, without a second question", () => {
  const f = asked();
  T.assertDispatch(T.at(f, "unreviewed", "approved"), f, "none");
  assert.deepStrictEqual(decisions(), [[f.sid, "asked", "G4"]]);
  assert.deepStrictEqual(T.gate.calls(), []);
  H.assertHalt(T.at(f, "unreviewed", "approved"), "blocked");
});
test("a refusal files nothing, is recorded as asked, and cannot be turned round", () => {
  const f = asked();
  T.assertStopped(T.at(f, "unreviewed", "declined"), f);
  assert.deepStrictEqual(decisions(), [[f.sid, "asked", "G4"]]);
  H.assertHalt(T.at(f, "unreviewed", "approved"), "blocked");
});
test("the answers to a normal confirmation do not approve an unreviewed filing", () => {
  const f = asked();
  for (const a of [["approved"], ["reviewer"], ["agree", "fine"]]) H.assertHalt(T.at(f, "decide", ...a), "blocked");
  T.assertDispatch(T.at(f, "unreviewed", "approved"), f, "none");
});
test("WORKFLOW_OFF keeps the gate in charge of an unreviewed finding", () => {
  const f = T.fixture();
  fs.writeFileSync(path.join(T.stateDir, `${f.sid}.workflow-off`), "fixture\n");
  T.stage(f, { final: INVALID, gate: "no" });
  T.assertDispatch(T.reviewed(surveyedFor(f), f), f, "none");
  assert.strictEqual(T.gate.calls().length, 1);
});
caseEnd();

caseBegin("a-caller-without-a-session-cannot-approve", "skills/issue-create/scripts/issue-create-driver/issue-review.js");
test("no PM is looked up, opus reviews, and a failed review files nothing and asks nothing", () => {
  const f = withPm({ final: INVALID });
  const first = T.run(["--at", "start", "--input", T.file(JSON.stringify(f.req))], { cwd: f.cwd });
  H.assertAction(first, "launch-worker");
  const sid = (/--session (no-session-[0-9a-f]+)/.exec(first.out) || [])[1];
  assert.ok(sid, first.show);
  const g = { ...f, sid };
  const r = T.reviewed(T.at(g, "survey", "complete", T.survey(g)), g);
  assert.deepStrictEqual(T.pm.calls(), []);
  T.assertStopped(r, g);
  assert.match(r.out, /session/i, "the way out is to run again from a session");
  assert.deepStrictEqual(decisions(), []);
});
caseEnd();

caseBegin("a-point-out-of-turn-is-refused", "skills/issue-create/scripts/issue-create-driver/review-pm.js");
test("each review point is taken only in its own phase, and a refusal leaves the phase open", () => {
  const f = withPm();
  const POINTS = [["review-pm", "listed", LIST], ["review-pick", "answered", PM.name], ["review-sent", "ok"], ["review-reply", "received", T.peer.ack()],
    ["review-reply", "timeout"], ["review-agent", "done"], ["unreviewed", "approved"]];
  const refused = (own) => {
    for (const p of POINTS.filter((x) => x[0] !== own)) H.assertHalt(T.at(f, ...p), "blocked");
  };
  surveyedFor(f);
  refused("review-pm");
  T.at(f, "review-pm", "listed", LIST);
  refused("review-sent");
  T.at(f, "review-sent", "ok");
  refused("review-reply");
  const r = T.at(f, "review-reply", "timeout");
  refused("review-agent");
  T.assertDispatch(T.reviewed(r, f), f, "none");
  refused("");
});
caseEnd();

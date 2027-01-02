"use strict";
// Tests: hooks/lib/early-precommit/record.js, hooks/workflow-mark/early-check-accept-handler.js, hooks/workflow-mark.js, hooks/lib/sentinel-patterns.js, hooks/lib/sentinel-patterns/ask-protected.js, hooks/workflow-state/cycle-state.js
// Tags: feature-3085, pre-commit, early-run, sentinel, workflow-mark, user-grant, adversarial, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered: an
//   approval is the PostToolUse call that follows the dialog.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, REPO } = require("./feature-3085-full-report/world");
const { makeGateWorld, ROOT_NAMES } = require("./feature-3085-full-report/gate-world");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-accept-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const G = makeGateWorld(W);
const L1 = "note.txt:1: bad word";
const L2 = "src/b.js:2: bad word";
const ONE = ROOT_NAMES(L1);
const TWO = ROOT_NAMES(L1, L2);
const BOUNDARIES = ["write_tests", "write_code", "docs"];
const all = (rows, f) => Promise.all(rows.map(f));
const kindOf = async (s, trigger, gates, opts) => (await G.pre(s, trigger, { gates, ...opts })).kind;
// passed(s, trigger) — what really follows a call the hook let through.
const passed = (s, trigger) => (trigger === "docs" ? G.post(s, "review-docs") : G.complete(s, trigger));

caseBegin("an-approval-holds-until-the-boundary-is-passed", "hooks/lib/early-precommit/record.js");
test("the same set is told and let through, again and again, until the boundary is passed", () => all(BOUNDARIES, async (trigger) => {
  const s = G.session(trigger);
  await G.stopAndAccept(s, trigger, trigger, TWO);
  for (const round of ["first", "rerun"]) {
    const r = await G.pre(s, trigger, { gates: TWO });
    assert.strictEqual(r.kind, "notify", `${trigger} ${round}`);
    assert.ok(r.text.includes("note.txt:1") && r.text.includes("src/b.js:2"), "every accepted violation is told");
  }
}));
caseEnd();

caseBegin("after-the-passage-the-approval-is-gone", "hooks/lib/early-precommit/record.js");
test("the same set stops again once the boundary was passed", () => all(BOUNDARIES, async (trigger) => {
  const s = G.session(trigger);
  await G.stopAndAccept(s, trigger, trigger, ONE);
  assert.strictEqual(await kindOf(s, trigger, ONE), "notify", trigger);
  await passed(s, trigger);
  if (trigger !== "docs") G.reopen(s, trigger);
  assert.strictEqual(await kindOf(s, trigger, ONE), "deny", trigger);
}));
caseEnd();

caseBegin("a-step-that-was-complete-already-is-passed-at-once", "hooks/lib/early-precommit/record.js");
test("for a step already complete the passage counts when the hook lets the call through", async () => {
  const s = G.session("write_code");
  G.complete(s, "write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  assert.strictEqual(await kindOf(s, "write_code", ONE), "notify");
  assert.strictEqual(await kindOf(s, "write_code", ONE), "deny");
});
caseEnd();

caseBegin("an-approval-is-for-one-boundary", "hooks/lib/early-precommit/record.js");
test("the same set at another boundary stops", async () => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  assert.strictEqual(await kindOf(s, "docs", ONE), "deny");
  assert.strictEqual(await kindOf(s, "write_code", ONE), "deny", "and the earlier approval is gone");
});
caseEnd();

caseBegin("any-other-set-ends-the-approval", "hooks/lib/early-precommit/record.js");
test("fewer, more, more of the same, or a cut-off set stops, and the first set stops after it", () => all([
  ["fewer", TWO, ONE], ["more", ONE, TWO], ["more of the same", ONE, ROOT_NAMES(L1, L1)],
  ["cut off", TWO, { ...ONE, "check-md-contracts": { throw: "fell over" } }],
], async ([label, first, second]) => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", first);
  const r = await G.pre(s, "write_code", { gates: second });
  assert.strictEqual(r.kind, "deny", label);
  if (label === "cut off") assert.ok(r.text.includes("check-md-contracts") && r.text.includes("note.txt:1"), r.text);
  assert.strictEqual(await kindOf(s, "write_code", first), "deny", `${label}: back to the first set`);
}));
caseEnd();

caseBegin("a-clean-run-ends-the-approval", "hooks/lib/early-precommit/record.js");
test("a clean run passes and drops the approval", async () => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  assert.strictEqual(await kindOf(s, "write_code", {}), "silent");
  assert.strictEqual(await kindOf(s, "write_code", ONE), "deny");
});
caseEnd();

caseBegin("unconfirmed-alone-does-not-stop", "hooks/lib/early-precommit/record.js");
test("an unconfirmed run without violations is told and let through", async () => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  assert.strictEqual(await kindOf(s, "write_code", { "check-md-contracts": { throw: "fell over" } }), "notify");
});
caseEnd();

caseBegin("review-tests-does-not-stop-a-second-time", "hooks/lib/early-precommit/record.js");
test("one approval carries write_tests through review-tests, by either way of completing", async () => {
  const byCommand = G.session("write_tests");
  await G.stopAndAccept(byCommand, "write_tests", "write_tests", ONE);
  assert.strictEqual(await kindOf(byCommand, "write_tests", ONE), "notify");
  G.complete(byCommand, "write_tests");
  assert.strictEqual((await G.pre(byCommand, "review_tests", { gates: ONE })).ran, false, "after the command");
  const byEvidence = G.session("review_tests");
  await G.stopAndAccept(byEvidence, "review_tests", "write_tests", ONE);
  assert.strictEqual(await kindOf(byEvidence, "review_tests", ONE), "notify");
  await G.post(byEvidence, "review-tests");
  assert.strictEqual((await G.pre(byEvidence, "review_tests", { gates: ONE })).ran, false, "after review-tests began");
});
caseEnd();

caseBegin("a-failed-command-keeps-the-approval", "hooks/lib/early-precommit/record.js");
test("when the command failed, review-tests runs and the approval still holds", async () => {
  const s = G.session("write_tests");
  await G.stopAndAccept(s, "write_tests", "write_tests", ONE);
  assert.strictEqual(await kindOf(s, "write_tests", ONE), "notify");
  const r = await G.pre(s, "review_tests", { gates: ONE });
  assert.deepStrictEqual([r.kind, r.ran], ["notify", true]);
});
caseEnd();

caseBegin("an-approval-that-does-not-fit-is-not-applied", "hooks/workflow-mark/early-check-accept-handler.js");
test("another key, another step, a missing or empty reason leave the boundary stopped", () => all([
  ["another key", "write_code", { key: "f".repeat(8) }], ["another step", "docs", {}], ["no reason", "write_code", { reason: "" }], ["a placeholder", "write_code", { reason: "none" }],
], async ([label, step, over]) => {
  const s = G.session("write_code");
  assert.strictEqual(await kindOf(s, "write_code", ONE), "deny", label);
  const r = await G.accept(s, step, over);
  assert.match(`${r.stdout}${r.stderr}`, /UNAPPLIED/, label);
  assert.ok(!G.record(s.sid).accepted, `${label}: an approval was recorded`);
  assert.strictEqual(await kindOf(s, "write_code", ONE), "deny", label);
}));
caseEnd();

caseBegin("an-approval-of-nothing-shown-is-not-applied", "hooks/workflow-mark/early-check-accept-handler.js");
test("with nothing shown no approval is recorded", async () => {
  const s = G.session("write_code");
  const r = await G.accept(s, "write_code", { key: "a".repeat(8) });
  assert.match(`${r.stdout}${r.stderr}`, /UNAPPLIED/);
  assert.ok(!(G.record(s.sid) || {}).accepted);
});
caseEnd();

caseBegin("the-recorded-approval", "hooks/workflow-mark.js");
test("the sentinel records one approval: step, set hash and event number, no text", async () => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  const rec = G.record(s.sid);
  assert.deepStrictEqual(Object.keys(rec.accepted).sort(), ["seq", "set_hash", "step"]);
  assert.strictEqual(rec.accepted.step, "write_code");
  assert.strictEqual(rec.accepted.set_hash, rec.displayed.set_hash);
  assert.ok(Number.isInteger(rec.accepted.seq));
  assert.ok(!JSON.stringify(rec).includes("bad word"));
});
caseEnd();

caseBegin("the-commit-still-blocks-an-accepted-violation", "hooks/lib/early-precommit/record.js");
test("the commit still blocks an accepted violation", async () => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  W.git(s.dir, ["add", "-A"]);
  const r = W.commit(s.dir, { gates: ONE });
  assert.strictEqual(r.status, 1);
  assert.strictEqual(r.markers.at(-1), "agents-repo-gate-check-root-names");
});
caseEnd();

caseBegin("a-corrupt-control-file-grants-nothing", "hooks/lib/early-precommit/record.js");
test("a corrupt control file is no approval and no passage", () => all(["{ not json", "[]", "null", "{\"accepted\":7,\"passed\":\"x\"}"], async (body) => {
  const s = G.session("write_code");
  await G.stopAndAccept(s, "write_code", "write_code", ONE);
  fs.writeFileSync(G.control(s.sid), body);
  assert.strictEqual(await kindOf(s, "write_code", ONE), "deny", `approval: ${body}`);
  const p = G.session("write_tests");
  assert.strictEqual(await kindOf(p, "write_tests", {}), "silent");
  G.complete(p, "write_tests");
  fs.writeFileSync(G.control(p.sid), body);
  assert.strictEqual(await kindOf(p, "review_tests", ONE), "deny", `passage: ${body}`);
}));
caseEnd();

caseBegin("a-new-cycle-drops-the-record", "hooks/workflow-state/cycle-state.js");
test("closing a cycle archives the control file and the long report", () => {
  const sid = "s-3085-cycle";
  G.F.seed(sid, G.F.completeRange("workflow_init", null));
  for (const name of ["early-precommit.json", "early-precommit-report.txt"]) {
    fs.mkdirSync(path.dirname(G.control(sid, name)), { recursive: true });
    fs.writeFileSync(G.control(sid, name), "{}");
  }
  G.F.need("hooks/workflow-state/cycle-state", "closeCycleIfFinished")(sid, "reinit-entry");
  assert.ok(G.F.raw(sid).events.some((e) => e.kind === "cycle_boundary"), "the fixture cycle was not closed");
  for (const name of ["early-precommit.json", "early-precommit-report.txt"]) assert.ok(!fs.existsSync(G.control(sid, name)), name);
});
caseEnd();

caseBegin("the-sentinel-form", "hooks/lib/sentinel-patterns.js");
test("the strict form is step, key and reason; a near miss is a sentinel but not a strict one", () => {
  const SP = require(path.join(REPO, "hooks", "lib", "sentinel-patterns.js"));
  const key = "0123abcd";
  const why = "the user accepted";
  for (const step of BOUNDARIES) {
    const cmd = G.sentinel(step, key, why);
    assert.deepStrictEqual([SP.isSentinel(cmd), SP.isStrictSentinel(cmd)], [true, true], cmd);
    assert.deepStrictEqual((SP.EARLY_CHECK_ACCEPTED_RE_DQ.exec(cmd) || []).slice(1), [step, key, why]);
  }
  for (const cmd of [
    G.sentinel("review_tests", key, why), G.sentinel("run_tests", key, why), G.sentinel("docs", "0123abc", why), G.sentinel("docs", "0123abcde", why),
    G.sentinel("docs", "0123ABCD", why), G.sentinel("docs", "0123abcg", why), G.sentinel("docs", key, ""), 'echo "<<WORKFLOW_EARLY_CHECK_ACCEPTED>>"',
    `echo "<<WORKFLOW_EARLY_CHECK_ACCEPTED: key=${key} step=docs ${why}>>"`,
    ...["a; b", "a | b", "a & b", "$(a)", "`a`"].map((r) => G.sentinel("docs", key, r)),
  ]) assert.deepStrictEqual([SP.isSentinel(cmd), SP.isStrictSentinel(cmd)], [true, false], cmd);
  for (const cmd of [`${G.sentinel("docs", key, why)} && ls`, `<<WORKFLOW_EARLY_CHECK_ACCEPTED: step=docs key=${key} ${why}>>`, 'echo "<<WORKFLOW_EARLY_CHECK_ACCEPTEDX>>"']) {
    assert.strictEqual(SP.isStrictSentinel(cmd), false, cmd);
  }
});
caseEnd();

caseBegin("the-sentinel-asks-the-user", "hooks/lib/sentinel-patterns/ask-protected.js");
test("the sentinel is ask-protected, and settings.json asks for it and never allows it", () => {
  const { ASK_PROTECTED } = require(path.join(REPO, "hooks", "lib", "sentinel-patterns", "ask-protected.js"));
  assert.ok(ASK_PROTECTED.some((e) => e.name === "EARLY_CHECK_ACCEPTED" && !e.prefix), "no EARLY_CHECK_ACCEPTED entry in ASK_PROTECTED");
  const { permissions } = JSON.parse(fs.readFileSync(path.join(REPO, "settings.json"), "utf8"));
  const named = (list) => list.filter((r) => r.includes("EARLY_CHECK_ACCEPTED"));
  assert.deepStrictEqual(named(permissions.ask), ['Bash(echo "<<WORKFLOW_EARLY_CHECK_ACCEPTED: *>>")']);
  assert.deepStrictEqual(named(permissions.allow), []);
});
caseEnd();

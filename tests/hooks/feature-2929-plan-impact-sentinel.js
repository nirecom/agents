// Tests: hooks/workflow-mark/plan-impact-handler.js, hooks/workflow-state/plan-impact/record.js, hooks/lib/sentinel-patterns.js, hooks/lib/sentinel-patterns/ask-protected.js, hooks/workflow-mark.js
// Tags: layer:TL2, scope:issue-specific, workflow, plan-impact, sentinel, ask-rule
"use strict";
// #2929: the user's own plan-impact verdict, its accepted form, and when it may be recorded.
// TL3 gap (what this test does NOT catch):
// - the permission dialog a live host shows for the echo (TL3-hook-merge-condition-sentinel-ask.js)
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const restore = isolate();
const P = require("./feature-2929-plan-impact/fixture");
const { unappliedFailure } = require("../lib/workflow-mark-output");

const { X, F, E, mark } = P;
after(() => { E.cleanup(); restore(); });

const NAME = "PLAN_IMPACT_USER_VERDICT";
const HANDLER = "hooks/workflow-mark/plan-impact-handler.js";
const GOOD = "the tests need no change";
const handle = (sid, cmd) => X.runHandler(E, HANDLER, sid, cmd);
const refusals = (r) => r.unapplied.concat(r.fatal).join("\n");

// recorded / refused — what one emission left behind; `count` is the verdict count before it.
function recorded(sid, r, count, name) {
  assert.strictEqual(refusals(r), "", `${name}: refused`);
  const all = P.verdictsOf(sid);
  assert.strictEqual(all.length, count + 1, `${name}: no verdict was recorded`);
  assert.strictEqual(all[count].by, "user", name);
  return all[count];
}
function refused(sid, r, before, name) {
  assert.strictEqual(r.handled, true, `${name}: the handler did not take the sentinel`);
  assert.match(refusals(r), /PLAN_IMPACT|plan-impact/, `${name}: no reason given`);
  assert.deepStrictEqual(X.events(sid), before, `${name}: the stream changed`);
}

caseBegin("sentinel-form", "hooks/lib/sentinel-patterns.js");
for (const c of [
  { name: "result=none", result: "none", reason: GOOD, ok: true },
  { name: "result=outline", result: "outline", reason: GOOD, ok: true },
  { name: "result=detail", result: "detail", reason: GOOD, ok: true },
  { name: "result=write_tests", result: "write_tests", reason: GOOD, ok: true },
  { name: "result=write_code", result: "write_code", reason: GOOD, ok: true },
  { name: "a three character reason", result: "none", reason: "abc", ok: true },
  { name: "a two character reason", result: "none", reason: "ab" },
  { name: "an empty reason", result: "none", reason: "" },
  { name: "an unknown step", result: "run_tests", reason: GOOD },
  { name: "the changed plan itself as target", result: "clarify_intent", reason: GOOD },
  { name: "a key of seven digits", result: "none", key: "0a1b2c3", reason: GOOD },
  { name: "a key in upper case", result: "none", key: "0A1B2C3D", reason: GOOD },
  { name: "a semicolon", result: "none", reason: "abc; rm x" },
  { name: "a pipe", result: "none", reason: "abc | x" },
  { name: "an ampersand", result: "none", reason: "abc & x" },
  { name: "a dollar", result: "none", reason: "abc $x" },
  { name: "a backtick", result: "none", reason: "abc `x`" },
  { name: "a parenthesis", result: "none", reason: "abc (x)" },
  { name: "a redirect", result: "none", reason: "abc > x" },
]) {
  test(`form: ${c.name} -> ${c.ok ? "recorded" : "refused"}`, () => {
    const sid = P.due("f");
    F.need(HANDLER, "handle");
    const cmd = P.userCmd(c.result, c.key || P.keyOf(sid), c.reason);
    const before = X.events(sid);
    const r = handle(sid, cmd);
    if (!c.ok) return refused(sid, r, before, c.name);
    const v = recorded(sid, r, 0, c.name);
    assert.strictEqual(v.result, c.result === "none" ? "none" : "return");
    assert.strictEqual(v.reason, c.reason);
  });
}
test("form: another sentinel is left to its own handler", () => {
  const r = handle(P.due("f"), 'echo "<<WORKFLOW_ABORT_ACCEPTED: some reason>>"');
  assert.strictEqual(Boolean(r.handled), false);
});
caseEnd();

caseBegin("user-return-by-state", "hooks/workflow-mark/plan-impact-handler.js");
for (const [state, make, count] of [
  ["due", () => P.due("r"), 0],
  ["returning", () => P.returning("r", "write_code"), 1],
  ["returned", () => P.returned("r", "write_code"), 1],
]) {
  test(`a user return from ${state} sets target, reason and fixes`, () => {
    const sid = make();
    const key = P.keyOf(sid);
    const v = recorded(sid, handle(sid, P.userCmd("detail", key, "section 2 names the old file")), count, state);
    assert.strictEqual(v.key, key);
    assert.deepStrictEqual([v.result, v.return_step], ["return", "detail"]);
    assert.deepStrictEqual(v.versions, P.versionsNow(sid));
    assert.strictEqual(v.reason, "section 2 names the old file");
    assert.strictEqual(v.fixes.length, 1);
    assert.strictEqual(v.fixes[0].step, "detail");
    assert.ok(JSON.stringify(v.fixes[0]).includes("section 2 names the old file"), JSON.stringify(v.fixes));
    assert.strictEqual(P.stateOf(sid).state, "returning");
    assert.strictEqual(P.stateOf(sid).reset_to, "detail");
  });
}
for (const [state, make] of [
  ["returning", () => P.returning("o", "detail")],
  ["returned", () => P.returned("o", "detail")],
]) {
  test(`a user none overrides a return in ${state} and leaves nothing to do`, () => {
    const sid = make();
    const key = P.keyOf(sid);
    const v = recorded(sid, handle(sid, P.userCmd("none", key, GOOD)), 1, state);
    assert.deepStrictEqual([v.result, v.key], ["none", key]);
    assert.deepStrictEqual(v.versions, P.versionsNow(sid));
    assert.strictEqual(v.reason, GOOD);
    assert.strictEqual(P.stateOf(sid).state, "idle");
    const evaluate = F.need("hooks/workflow-state/plan-impact/evaluate.js", "evaluatePlanImpact");
    assert.strictEqual(P.inConfig(null, () => evaluate(sid, F.read(sid), { repoDir: E.REPO })).answer, "clear");
  });
}
caseEnd();

caseBegin("record-conditions", "hooks/workflow-state/plan-impact/record.js");
for (const c of [
  { name: "none while no judgement is due", make: () => P.planned("c"), result: "none" },
  { name: "return while no judgement is due", make: () => P.planned("c"), result: "detail" },
  { name: "none for a key from before a re-confirmation", make: () => P.due("c"), result: "none", then: (sid) => P.confirm(sid, "clarify_intent", "intent v3") },
  { name: "return for a key from before a re-confirmation", make: () => P.due("c"), result: "detail", then: (sid) => P.confirm(sid, "clarify_intent", "intent v3") },
  { name: "none while a plan is edited, not confirmed", make: () => P.due("c"), result: "none", then: (sid) => P.writePlan(sid, "outline", "outline draft") },
  { name: "return while a plan is edited, not confirmed", make: () => P.due("c"), result: "detail", then: (sid) => P.writePlan(sid, "outline", "outline draft") },
  { name: "none while a confirmed plan file is gone", make: () => P.due("c"), result: "none", then: (sid) => fs.rmSync(P.planPath(sid, "detail")) },
]) {
  test(`not recorded: ${c.name}`, () => {
    const sid = c.make();
    const key = P.keyOf(sid);
    if (c.then) c.then(sid);
    const before = X.events(sid);
    refused(sid, handle(sid, P.userCmd(c.result, key, GOOD)), before, c.name);
  });
}
test("recorded: a plan that was never confirmed does not count as edited", () => {
  const sid = P.planned("c", { unconfirmed: true });
  P.confirm(sid, "clarify_intent", "intent v1");
  P.confirm(sid, "clarify_intent", "intent v2");
  P.writePlan(sid, "detail", "detail text no one confirmed");
  recorded(sid, handle(sid, P.userCmd("none", P.keyOf(sid), GOOD)), 0, "never confirmed");
});
test("recorded: a skipped plan does not count as edited", () => {
  const sid = P.planned("c");
  P.batch(sid, [F.st("outline", "skipped")]);
  P.confirm(sid, "clarify_intent", "intent v2");
  P.writePlan(sid, "outline", "outline draft");
  const v = recorded(sid, handle(sid, P.userCmd("none", P.keyOf(sid), GOOD)), 0, "skipped");
  assert.strictEqual(v.versions.outline, null);
  assert.strictEqual(v.versions.clarify_intent, P.shaNow(sid, "clarify_intent"));
});
caseEnd();

// The key binds a verdict to one confirmed set of plans; it must survive the damage it lets the user out of.
caseBegin("group-key", "hooks/workflow-state/plan-impact/record.js");
test("the key is 8 hex digits and stays put while nothing is confirmed", () => {
  const sid = P.due("k");
  const key = P.keyOf(sid);
  assert.match(key, /^[0-9a-f]{8}$/);
  P.complete(sid, "review_tests");
  assert.strictEqual(P.keyOf(sid), key);
});
test("confirming the old text again gives a new key", () => {
  const sid = P.planned("k");
  const first = P.keyOf(sid);
  P.confirm(sid, "clarify_intent", "intent v2");
  const second = P.keyOf(sid);
  P.confirm(sid, "clarify_intent", "intent v1");
  assert.strictEqual(new Set([first, second, P.keyOf(sid)]).size, 3);
});
test("the key needs neither the snapshot files nor fold.js", () => {
  const sid = P.due("k");
  const key = P.keyOf(sid);
  fs.rmSync(P.controlDir(sid), { recursive: true });
  assert.strictEqual(P.keyOf(sid), key);
  const script = "const m = require(process.argv[1]); process.stdout.write(m.planImpactKey(JSON.parse(process.argv[2])));";
  const events = JSON.stringify(X.events(sid).filter((e) => e.kind === "plan_confirmed"));
  const r = spawnSync(process.execPath, ["-r", P.breakModule("hooks/workflow-state/plan-impact/fold.js"), "-e", script, path.join(F.ROOT, P.RECORD), events], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.stdout, key, r.stderr);
});
caseEnd();

caseBegin("ask-protected-entry", "hooks/lib/sentinel-patterns/ask-protected.js");
test("the sentinel is ask-protected and settings.json carries its ask row", () => {
  const entry = F.mod("hooks/lib/sentinel-patterns/ask-protected.js").ASK_PROTECTED.find((e) => e.name === NAME);
  assert.ok(entry, "no ASK_PROTECTED entry");
  assert.strictEqual(entry.askRow, `Bash(echo "<<WORKFLOW_${NAME}: *>>")`);
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  assert.ok(settings.permissions.ask.includes(entry.askRow), "settings.json has no such ask row");
});
caseEnd();

// The real hook: each refused form is followed by the accepted one, so a refusal cannot stand for "unknown sentinel".
caseBegin("workflow-mark-dispatch", "hooks/workflow-mark.js");
for (const [name, wrap, extra, why] of [
  ["a subagent call", (c) => c, { agentId: "agent-1" }, /subagent/i],
  ["a chained echo", (c) => `git status && ${c}`, {}, /PLAN_IMPACT_USER_VERDICT is ask-protected/],
  ["a padded echo", (c) => `${c} `, {}, /PLAN_IMPACT_USER_VERDICT is ask-protected/],
  ["a failed echo", (c) => c, { exitCode: 1 }, /NOT applied/],
]) {
  test(`${name} records nothing; the standalone echo of the main conversation is recorded`, () => {
    const sid = P.due("d");
    const cmd = P.userCmd("none", P.keyOf(sid), GOOD);
    assert.strictEqual(unappliedFailure(mark(sid, wrap(cmd), extra), why), null);
    assert.strictEqual(P.verdictsOf(sid).length, 0, `${name}: a verdict was recorded`);
    P.userNone(sid, P.keyOf(sid), GOOD);
    assert.deepStrictEqual(P.verdictsOf(sid)[0].versions, P.versionsNow(sid));
  });
}
test("a standalone echo with no key is refused by the plan-impact handler, not ignored", () => {
  const sid = P.due("d");
  const before = X.events(sid);
  const r = mark(sid, `echo "<<WORKFLOW_${NAME}: result=none reason=${GOOD}>>"`);
  assert.strictEqual(unappliedFailure(r, /PLAN_IMPACT|plan-impact/), null);
  assert.doesNotMatch(r.stderr + r.stdout, /no handler for this sentinel/);
  assert.deepStrictEqual(X.events(sid), before);
});
test("a stale key reaches the user as a plan-impact refusal", () => {
  const sid = P.due("d");
  const cmd = P.userCmd("none", P.keyOf(sid), GOOD);
  P.confirm(sid, "clarify_intent", "intent v3");
  const r = mark(sid, cmd);
  assert.strictEqual(unappliedFailure(r, /PLAN_IMPACT|plan-impact/), null);
  assert.doesNotMatch(r.stderr + r.stdout, /no handler for this sentinel/);
  assert.strictEqual(P.verdictsOf(sid).length, 0);
});
caseEnd();

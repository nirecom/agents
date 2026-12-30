#!/usr/bin/env node
"use strict";
// Tests: bin/session-close-complete.js, bin/render-final-report.js, bin/session-close-render-sc7.js, bin/verbatim-display, bin/supervisor-write-alert
// Tags: TL2, session-close, final-report, verbatim-display, resume, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
// #3382: every way to close a session goes registration -> display -> marks, can be started again from any
// point, and every caller treats the five registration states alike.
// TL3 gap (what this test does NOT catch):
// - the model following the skill text between the commands
// Closest-to-action mitigation: each command of the skill runs as a child process, in the order the skill gives.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const JA = { CONV_LANG: "japanese" };
const DONE = ["complete", "complete"];
// finish(sid) — the skill's commands after the display.
function finish(sid, label, env) {
  const phase = V.closeAlertPhase(sid, { env });
  assert.strictEqual(phase.rc, 0, `${label}: close-alert-phase: ${phase.out} ${phase.err}`);
  V.runLeftovers(sid);
  const r = V.complete(sid, { env });
  assert.strictEqual(r.rc, 0, `${label}: closing CLI: ${r.out} ${r.err}`);
  assert.deepStrictEqual(V.marks(sid), DONE, `${label}: both marks`);
}

const META_SKIPS = ["detail", "branching_complete", "write_tests", "review_tests", "write_code", "run_tests",
  "review_security", "docs", "review_docs", "push_branch", "user_verification", "merge_to_main", "cleanup"];
function otherHost() {
  gitInit(V.base().cwd);
  const r = spawnSync("git", ["-C", V.base().cwd, "remote", "add", "origin", "https://gitlab.example.com/a/b.git"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `fixture: remote: ${r.stderr}`);
}
const withoutIssue = (sid) => fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), "# Intent\n\n## Issues\n\n- (none)\n");
const ROUTES = [
  ["pull_request", { deliveryPath: "pull_request" }],
  ["direct", { deliveryPath: "direct", without: ["push_branch", "cleanup"] }],
  ["wf-meta", { deliverable: "wf-meta", without: META_SKIPS }],
  ["no-issue", {}, withoutIssue],
  ["not-GitHub", {}, otherHost],
];

caseBegin("routes-to-the-marks", "bin/session-close-complete.js");
for (const [name, opts, prepare] of ROUTES) {
  test(`${name}: from the registration over the display to both marks`, () => {
    const sid = V.newSession(name, opts);
    if (prepare) prepare(sid);
    assert.strictEqual(V.status(sid).status, "none", `${name}: before`);
    const body = V.register(sid);
    assert.strictEqual(V.status(sid).status, "unshown", `${name}: registered`);
    assert.strictEqual(V.render(sid, V.FINDINGS).result, "NONE", `${name}: no findings`);
    V.say(sid, body);
    assert.strictEqual(V.status(sid).status, "shown", `${name}: printed`);
    finish(sid, name);
  });
}
caseEnd();

caseBegin("routes-translated", "bin/render-final-report.js");
test("with another language both renderers go TRANSLATE, MISSING, BODY and the close reaches the marks", () => {
  const sid = V.proseSession("translated");
  V.addFindings(sid, ["The release notes miss one change.", "The build log hides a warning."]);
  const bodies = [V.REPORT, V.FINDINGS].map((kind) => {
    const first = V.render(sid, kind, { env: JA });
    assert.strictEqual(first.result, "TRANSLATE", `${kind}: ${first.out} ${first.err}`);
    const [left, ...given] = Object.keys(V.items(first));
    const second = V.submit(sid, kind, { draft: first.draft, items: V.translate(given) }, JA);
    assert.strictEqual(second.result, "MISSING", `${kind}: ${second.out} ${second.err}`);
    const third = V.submit(sid, kind, { draft: second.draft, items: V.translate([left]) }, JA);
    assert.strictEqual(third.result, "BODY", `${kind}: ${third.out} ${third.err}`);
    return third.content.replace(/\n+$/, "");
  });
  V.say(sid, bodies.join("\n\n"));
  for (const kind of [V.REPORT, V.FINDINGS]) assert.strictEqual(V.status(sid, kind).status, "shown", `${kind}: printed`);
  finish(sid, "translated", JA);
});
caseEnd();

caseBegin("routes-findings-resume", "bin/session-close-render-sc7.js");
for (const point of ["not registered", "not shown", "shown"]) {
  test(`the close can start again with the findings ${point}`, () => {
    const sid = V.newSession("resume");
    V.addFindings(sid);
    V.display(sid);
    const earlier = point === "not registered" ? null : V.register(sid, V.FINDINGS);
    if (point === "shown") V.say(sid, earlier);
    V.user(sid, "Go on with the close.");
    const r = V.render(sid, V.FINDINGS);
    assert.deepStrictEqual([r.result, r.status], ["BODY", point === "shown" ? "shown" : "unshown"], `${point}: ${r.out} ${r.err}`);
    const body = r.content.replace(/\n+$/, "");
    if (earlier !== null) assert.strictEqual(body, earlier, `${point}: the saved body`);
    assert.strictEqual(V.readRegistry(sid, V.FINDINGS).entries.length, 1, `${point}: one registration`);
    if (point !== "shown") V.say(sid, body);
    finish(sid, point);
    assert.ok(V.surfacedAt(sid), `${point}: findings_surfaced_at`);
  });
}
caseEnd();

caseBegin("routes-previous-cycle", "bin/render-final-report.js");
test("a report shown in the previous cycle does not skip the rendering of this one", () => {
  const sid = V.newSession("cycle");
  V.writeEnvFile(sid, { PR_TITLE: "The first title" });
  const first = V.display(sid);
  assert.strictEqual(V.status(sid).status, "shown", "shown in the first cycle");
  V.nextCycle(sid);
  V.writeEnvFile(sid, { PR_TITLE: "The second title" });
  const s = V.status(sid);
  assert.deepStrictEqual([s.status, s.rc], ["none", 3], "nothing registered in this cycle");
  const body = V.register(sid);
  assert.ok(first.includes("The first title") && body.includes("The second title"), `rendered again: ${body}`);
  V.say(sid, body);
  finish(sid, "second cycle");
});
caseEnd();

const STORED = "A stored body.\n- kept as it is";
const PLACE = {
  none: () => {},
  unreadable: (sid, kind) => V.writeRegistry(sid, kind, "{ not json"),
  unshown: (sid, kind) => { V.placeEntry(sid, kind, STORED); V.say(sid, "Not printed yet."); },
  undecidable: (sid, kind) => { V.placeEntry(sid, kind, STORED); fs.rmSync(V.transcriptPath(sid)); },
  shown: (sid, kind) => V.placeShown(sid, kind, STORED),
};
// inState(kind, state) — a session with findings whose registration of the kind stands in the given state.
function inState(kind, state) {
  const sid = V.newSession(`state-${state}`);
  V.addFindings(sid);
  PLACE[state](sid, kind);
  return sid;
}
const STORED_STATES = ["unshown", "undecidable", "shown"];

caseBegin("states-renderers", "bin/render-final-report.js");
for (const kind of [V.REPORT, V.FINDINGS]) {
  test(`${kind}: draws only without a readable registration, and returns the saved body otherwise`, () => {
    for (const state of Object.keys(PLACE)) {
      const sid = inState(kind, state);
      const r = V.render(sid, kind);
      const label = `${kind} ${state}`;
      const saved = STORED_STATES.includes(state);
      assert.deepStrictEqual([r.rc, r.result, r.status], [0, "BODY", saved ? state : "unshown"], `${label}: ${r.out} ${r.err}`);
      const body = r.content.replace(/\n+$/, "");
      assert.strictEqual(body === STORED, saved, `${label}: ${saved ? "the saved" : "a new"} body: ${body}`);
      const { entries } = V.readRegistry(sid, kind);
      assert.deepStrictEqual(entries.map((e) => e.body.replace(/\n+$/, "")), [body], `${label}: the registration`);
    }
  });
}
caseEnd();

caseBegin("states-status", "bin/verbatim-display");
test("status exits 3 for none and unshown, 0 for the rest, with the body where one is owed", () => {
  const WANT = { none: [3, null], unreadable: [0, null], unshown: [3, STORED], undecidable: [0, STORED], shown: [0, null] };
  for (const kind of [V.REPORT, V.FINDINGS]) {
    for (const [state, [rc, body]] of Object.entries(WANT)) {
      const s = V.status(inState(kind, state), kind);
      assert.deepStrictEqual([s.status, s.rc, s.body], [state, rc, body], `${kind} ${state}: ${s.err}`);
    }
  }
});
caseEnd();

const REFUSED = ["none", "unshown"];

caseBegin("states-mark-findings-surfaced", "bin/supervisor-write-alert");
for (const state of Object.keys(PLACE)) {
  test(`findings ${state}: ${REFUSED.includes(state) ? "not recorded" : "recorded"} as surfaced`, () => {
    const sid = inState(V.FINDINGS, state);
    const r = V.run("bin/supervisor-write-alert", ["--session-id", sid, "--mark-findings-surfaced"]);
    const refused = REFUSED.includes(state);
    assert.strictEqual(r.rc !== 0, refused, `${state}: exit ${r.rc}: ${r.out} ${r.err}`);
    assert.strictEqual(Boolean(V.surfacedAt(sid)), !refused, `${state}: findings_surfaced_at`);
  });
}
caseEnd();

caseBegin("states-broken-recovers", "bin/render-final-report.js");
test("from a broken registration the close draws, registers, shows and marks", () => {
  const sid = V.newSession("recover");
  V.writeRegistry(sid, V.REPORT, "{ not json");
  assert.strictEqual(V.status(sid).status, "unreadable", "before");
  const body = V.register(sid);
  assert.strictEqual(V.status(sid).status, "unshown", "registered again");
  V.say(sid, body);
  assert.strictEqual(V.status(sid).status, "shown", "printed");
  finish(sid, "recovered");
});
caseEnd();

const SOURCE = { [V.REPORT]: V.PROSE.title, [V.FINDINGS]: V.PROSE.finding };
const denied = (kind) => V.denyWrites(`verbatim-display-${kind}.json`);
// assertUnsaved(kind, r, texts, label) — the body could not be saved: it is given all the same, with the reason.
function assertUnsaved(kind, r, texts, label) {
  assert.deepStrictEqual([r.rc, r.result, r.status], [0, "BODY", "undecidable"], `${label} ${kind}: ${r.out} ${r.err}`);
  for (const text of texts) assert.ok(r.content.includes(text), `${label} ${kind}: the body holds "${text}": ${r.content}`);
  assert.match(r.err, /EACCES|simulated write failure/, `${label} ${kind}: the reason is on stderr`);
}
function proseWithFindings(tag) {
  const sid = V.proseSession(tag);
  V.addFindings(sid, [V.PROSE.finding]);
  return sid;
}
function unsavedRegistration(kind) {
  const sid = proseWithFindings("unsaved");
  assertUnsaved(kind, V.render(sid, kind, { env: denied(kind) }), [SOURCE[kind]], "registration");
  const s = V.status(sid, kind);
  assert.deepStrictEqual([s.status, s.rc], ["none", 3], `${kind}: nothing is registered`);
}
function unsavedDraft(kind) {
  const sid = proseWithFindings("unsaved-draft");
  const env = { ...JA, ...denied(kind) };
  assertUnsaved(kind, V.render(sid, kind, { env }), [SOURCE[kind]], "draft");
  const first = V.render(sid, kind, { env: JA });
  assert.strictEqual(first.result, "TRANSLATE", `${kind}: fixture: a draft is saved: ${first.out} ${first.err}`);
  const numbers = Object.keys(V.items(first));
  const r = V.submit(sid, kind, { draft: first.draft, items: V.translate(numbers) }, env);
  assertUnsaved(kind, r, numbers.map((n) => V.translated(n)), "translated");
}

caseBegin("unsaved-final-report", "bin/render-final-report.js");
test("final report: a registration that cannot be saved still gives the body and registers nothing", () => unsavedRegistration(V.REPORT));
test("final report: without a saved draft the body is in the source language; an unsaved translated body is given", () => unsavedDraft(V.REPORT));
caseEnd();

caseBegin("unsaved-findings", "bin/session-close-render-sc7.js");
test("findings: a registration that cannot be saved still gives the body and registers nothing", () => unsavedRegistration(V.FINDINGS));
test("findings: without a saved draft the body is in the source language; an unsaved translated body is given", () => unsavedDraft(V.FINDINGS));
caseEnd();

caseBegin("unsaved-shown-at", "bin/verbatim-display");
test("a printed body counts as shown when the time of its display cannot be saved", () => {
  const sid = V.newSession("unsaved-shown");
  V.display(sid);
  const s = V.status(sid, V.REPORT, { env: denied(V.REPORT) });
  assert.deepStrictEqual([s.status, s.rc], ["shown", 0], `${s.out} ${s.err}`);
  assert.ok(!V.readRegistry(sid, V.REPORT).entries[0].shown_at, "fixture: nothing was saved");
});
caseEnd();

caseBegin("routes-without-the-stop-hook", "bin/session-close-complete.js");
test("without the display Stop hook a printed body is found in the transcript and not asked for again", () => {
  const sid = V.newSession("nohook");
  const body = V.display(sid);
  assert.ok(!V.readRegistry(sid, V.REPORT).entries[0].shown_at, "fixture: nobody has recorded the display");
  V.runLeftovers(sid);
  const r = V.complete(sid);
  assert.strictEqual(r.rc, 0, `the CLI finds it: ${r.out} ${r.err}`);
  assert.ok(!r.out.includes(body), "the body is not printed again");
  const again = V.render(sid);
  assert.deepStrictEqual([again.result, again.status], ["BODY", "shown"], "a renderer run says shown");
});
caseEnd();

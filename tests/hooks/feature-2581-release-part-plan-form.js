"use strict";
// Tests: hooks/workflow-state/release-parts/plan-form.js, hooks/workflow-state/plan-impact/confirm-capture.js
// Tags: feature-2581, release-part, detail-plan, declaration, scope:issue-specific, TL1, TL2, pwsh-not-required
// #2581: how a detail plan names its release parts, and what the approval of the plan records.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F } = P;
const SB = F.makeBase("f2581pf-");
const REPO = F.makeRepo(path.join(SB, "repo"));
F.git(["-C", REPO, "branch", "-M", "main"]);
const MAIN = F.git(["-C", REPO, "rev-parse", "main"]).trim();
F.git(["-C", REPO, "update-ref", "refs/remotes/origin/main", MAIN]);
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const parse = (text) => F.need(P.M.form, "parsePlanForm")(text);
const TWO = P.PARTS.slice(0, 2);
const declarations = (sid) => P.eventsOf(sid, "release_parts_declared");
// planned(sid, opts): a session at the detail step, in the fixture repo.
const planned = (sid, o = {}) => P.session(sid, { step: "detail", cwd: REPO, ...o });
const EST = { tests: [10, 20, 30], other: [40, 50, 60] };
const numbers = (e) => ({ tests: Object.values(e.tests), other: Object.values(e.other) });

caseBegin("reads-every-field-of-every-part", "hooks/workflow-state/release-parts/plan-form.js");
test("reads-every-field-of-every-part", () => {
  const form = parse(P.planText([P.part(1, "reader", ["a.txt", "dir/with space.js"]), P.PARTS[1], P.PARTS[2]]));
  assert.deepStrictEqual(form.parts.map(({ number, name, files, removes_old_side }) => ({ number, name, files, removes_old_side })),
    [P.part(1, "reader", ["a.txt", "dir/with space.js"]), P.PARTS[1], P.PARTS[2]]);
  for (const p of form.parts) assert.deepStrictEqual(numbers(p.estimate), EST);
});
caseEnd();

caseBegin("single-release-plan-has-one-estimate", "hooks/workflow-state/release-parts/plan-form.js");
test("single-release-plan-has-one-estimate", () => {
  const form = parse(`# Detail\n\n## Delivery plan\n\n${P.ESTIMATE}\n\n## Steps\n\n1. Work.\n`);
  assert.deepStrictEqual(form.parts, []);
  assert.deepStrictEqual(numbers(form.estimate), EST);
});
caseEnd();

caseBegin("plan-without-the-section-is-no-split", "hooks/workflow-state/release-parts/plan-form.js");
test("plan-without-the-section-is-no-split", () => {
  // The heading form counts only inside the two sections, and a fenced example defines nothing.
  for (const text of ["# Detail\n\n## Steps\n\n1. Work.\n", "", "# Detail\n\n## Background\n\n### Release part 1: x\n",
    "# Detail\n\n## Delivery plan\n\n```\n### Release part 1: x\n### Release part 2: y\n```\n"]) {
    assert.deepStrictEqual(parse(text).parts, [], JSON.stringify(text));
  }
});
caseEnd();

const plan = P.planText(TWO);
const BROKEN = [
  ["a gap in the numbers", P.planText([P.PARTS[0], P.PARTS[2]])],
  ["numbers from 0", P.planText([P.part(0, "zero", ["a.txt"]), P.PARTS[0]])],
  ["the same number twice", P.planText([P.PARTS[0], P.part(1, "again", ["b.txt"])])],
  ["a part with no name", plan.replace("### Release part 2: writer", "### Release part 2:")],
  ["Steps repeats a part", P.planText(TWO, { steps: [TWO[0], TWO[1], TWO[1]] })],
  ["Steps uses another name", P.planText(TWO, { steps: [TWO[0], P.part(2, "other", ["b.txt"])] })],
  ["Steps has a part the definition lacks", P.planText(TWO, { steps: P.PARTS })],
  ["Steps lacks a defined part", P.planText(TWO, { steps: [TWO[0]] })],
  ["no Files", plan.replace("- Files:\n  - a.txt\n", "")],
  ["an empty Files", plan.replace("  - a.txt\n", "")],
  ["a glob in Files", plan.replace("a.txt", "src/*.js")],
  ["an absolute path in Files", plan.replace("a.txt", "/etc/a.txt")],
  ["a path out of the repository", plan.replace("a.txt", "../a.txt")],
  ["no Removes old side", plan.replace("- Removes old side: no\n", "")],
  ["another word for Removes old side", plan.replace("old side: no", "old side: maybe")],
  ["no Estimate", plan.replace(`${P.ESTIMATE}\n`, "")],
  ["an Estimate with separators", plan.replace("10/20/30", "1,000/2,000/3,000")],
  ["an Estimate with two values", plan.replace("10/20/30", "10/20")],
  ["an Estimate out of order", plan.replace("10/20/30", "30/20/10")],
];

caseBegin("broken-form-is-refused-with-a-place", "hooks/workflow-state/release-parts/plan-form.js");
test("broken-form-is-refused-with-a-place", () => {
  parse(plan);
  for (const [name, text] of BROKEN) {
    assert.notStrictEqual(text, plan, `fixture: ${name} changes the plan`);
    assert.throws(() => parse(text), (e) => e.name === "PlanFormError" && /\d/.test(e.message), name);
  }
});
caseEnd();

caseBegin("approval-records-the-declaration", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("approval-records-the-declaration", () => {
  planned("pf-declare");
  P.approveDetail("pf-declare", P.planText());
  const [event, ...more] = declarations("pf-declare");
  assert.ok(event, "no release_parts_declared was recorded");
  assert.deepStrictEqual(more, []);
  assert.deepStrictEqual(event.parts.map(({ number, name, files, removes_old_side }) => ({ number, name, files, removes_old_side })), P.PARTS);
  assert.strictEqual(event.main_commit, MAIN);
  assert.strictEqual(P.statusOf("pf-declare", "detail"), "complete");
  P.approveDetail("pf-declare", P.planText());
  assert.strictEqual(declarations("pf-declare").length, 1, "the same plan approved again adds nothing");
});
caseEnd();

caseBegin("changed-parts-are-declared-again", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("changed-parts-are-declared-again", () => {
  planned("pf-change");
  P.approveDetail("pf-change", P.planText(TWO));
  P.approveDetail("pf-change", P.planText(P.PARTS));
  assert.deepStrictEqual(declarations("pf-change").map((e) => e.parts.length), [2, 3]);
});
caseEnd();

caseBegin("no-split-records-nothing", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("no-split-records-nothing", () => {
  F.need(P.M.form, "parsePlanForm");
  for (const [sid, text] of [["pf-zero", "# Detail\n\n## Steps\n\n1. Work.\n"], ["pf-one", P.planText([P.PARTS[0]])]]) {
    planned(sid);
    P.approveDetail(sid, text);
    assert.deepStrictEqual(declarations(sid), [], sid);
    assert.strictEqual(P.statusOf(sid, "detail"), "complete", sid);
  }
});
caseEnd();

caseBegin("removing-the-headings-cancels-before-a-release", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("removing-the-headings-cancels-before-a-release", () => {
  for (const [sid, text] of [["pf-cancel-0", "# Detail\n\n## Steps\n\n1. Work.\n"], ["pf-cancel-1", P.planText([P.PARTS[0]])]]) {
    planned(sid);
    P.approveDetail(sid, P.planText());
    P.approveDetail(sid, text);
    assert.deepStrictEqual(declarations(sid).map((e) => e.parts.length), [3, 0], sid);
  }
});
caseEnd();

// released(sid): the three parts are declared and part 1 is out.
function released(sid) {
  P.session(sid, { cwd: REPO, parts: P.PARTS, detail: P.planText() });
  P.nextPart(sid, 1);
  return P.rawEvents(sid).length;
}
// refused(sid, text, pattern): the approval throws and confirms, declares and completes nothing.
function refused(sid, text, pattern) {
  const count = () => ["step_status", "plan_confirmed", "release_parts_declared"].map((k) => P.eventsOf(sid, k).length);
  const before = count();
  assert.throws(() => P.approveDetail(sid, text), (e) => !["InvalidEventError", "GlossaryCheckIncompleteError"].includes(e.name) && pattern.test(e.message), sid);
  assert.deepStrictEqual(count(), before, sid);
}

caseBegin("removing-the-headings-after-a-release-is-refused", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("removing-the-headings-after-a-release-is-refused", () => {
  released("pf-late-0");
  refused("pf-late-0", "# Detail\n\n## Steps\n\n1. Work.\n", /release-part end/);
  released("pf-late-1");
  refused("pf-late-1", P.planText([P.PARTS[0]]), /release-part end/);
});
caseEnd();

caseBegin("released-part-cannot-change-but-later-ones-can", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("released-part-cannot-change-but-later-ones-can", () => {
  for (const [i, first] of [P.part(1, "renamed", ["a.txt"]), P.part(1, "reader", ["a.txt", "z.txt"]), P.part(1, "reader", ["a.txt"], true)].entries()) {
    released(`pf-past-${i}`);
    refused(`pf-past-${i}`, P.planText([first, P.PARTS[1], P.PARTS[2]]), /1/);
  }
  released("pf-future");
  P.approveDetail("pf-future", P.planText([P.PARTS[0], P.part(2, "writer", ["b.txt", "d.txt"]), P.part(3, "late", ["e.txt"]), P.part(4, "removal", ["c.txt"], true)]));
  assert.deepStrictEqual(declarations("pf-future").map((e) => e.parts.length), [3, 4]);
});
caseEnd();

caseBegin("broken-form-refuses-the-completion", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("broken-form-refuses-the-completion", () => {
  planned("pf-broken");
  refused("pf-broken", P.planText([P.PARTS[0], P.PARTS[2]]), /\d/);
  assert.notStrictEqual(P.statusOf("pf-broken", "detail"), "complete");
  P.approveDetail("pf-broken", P.planText());
  assert.strictEqual(P.statusOf("pf-broken", "detail"), "complete", "the corrected plan passes");
});
caseEnd();

caseBegin("approval-after-the-end-declares-nothing", "hooks/workflow-state/plan-impact/confirm-capture.js");
test("approval-after-the-end-declares-nothing", () => {
  released("pf-ended");
  P.append("pf-ended", P.ended(1, true));
  const before = declarations("pf-ended").length;
  P.approveDetail("pf-ended", `${P.planText()}\nReworded.\n`);
  assert.strictEqual(declarations("pf-ended").length, before);
  assert.strictEqual(F.need(P.M.parts, "totalParts")(P.io().readState("pf-ended")), 1);
});
caseEnd();

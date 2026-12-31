"use strict";
// tests/bin/feature-3331-procedure-steps-notes.js
// Tests: bin/lib/procedure-steps/notes-promotion.js
// Tags: TL2, procedure-steps, notes-promotion, worktree-notes, issue-create, scope:issue-specific, issue-3331
// #3331: the branches of notes-promotion (NP-1 to NP-11). The CLI files nothing: /issue-create and the dialog are handed over.
// TL3 gap (what this test does NOT catch):
// - /issue-create itself, the PM that is consulted before filing, and the dialog of the final list.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { S, makeProcedures, go, ask, done, blocked } = require("./feature-3331-procedure-steps/world");
const F = require("./feature-3331-procedure-steps/fixtures");

const P = makeProcedures();
after(P.W.cleanup);
const T = S.triage;
const NAME = "notes-promotion";
const HIGH = [F.entry("eeeeeeee", 3, "high one"), F.entry("ffffffff", 4, "high two")];
const START = { input: F.CALLER };
const run = (n, steps, o) => P.walk(NAME, steps, { cli: n.cli, ...o });
const prepare = (n) => go("prepared", { cmds: [`${T} consult prepare ${n.file} `] });
const CREATE = "NEXT_SKILL=issue-create";
// consulted(n, first, resolved, want, dialog): from the start to the question of the final list.
const consulted = (n, { first = ["start", START, prepare(n)], resolved = F.RESOLVED, cmds = [], has = [] } = {}) => [first,
  ["prepared", { input: F.prepared(F.SELF) }, go("self")], ["self", {}, go("resolved", { cmds: [`${T} consult resolve ${n.file} `] })],
  ["resolved", { input: resolved }, go("dialog", { cmds: [...cmds, `${T} consult dialog ${n.file} `], has })]];
const asked = (n, o) => [...consulted(n, o), ["dialog", { input: F.DIALOG }, ask("notes-promotion.final-list", "answer", { has: ["Which findings are filed?", "One finding", "A bundle"] })]];

caseBegin("silent-ends", "bin/lib/procedure-steps/notes-promotion.js");
test("no notes, nobody to answer, no GitHub or nothing written: no command and no further lookup", () => {
  const full = F.notes(P, { finalList: F.FINAL });
  const empty = F.notes(P, {}, "# Notes\n## BugsFound\n- (none)\n## RelatedTasks\n- (none)\n## NextTasks\n- (none)\n");
  const steps = [["start", START, done({ not: [CREATE] })]];
  for (const skipReason of ["owned-by-session-close", "notes-path-unresolved"]) {
    run({ cli: { [T]: [{ match: "^resolve", stdout: JSON.stringify({ action: "skip", skipReason }) }] } }, steps);
  }
  for (const env of [{ CI: "1" }, { CLAUDE_NON_INTERACTIVE: "1" }]) run(full, steps, { env });
  run({ cli: { ...full.cli, [S.github]: 1 } }, steps);
  run(empty, steps);
  assert.deepStrictEqual(P.calls(T).map((c) => c.text), ["resolve --caller issue-close-finalize --issue 7"]);
});
test("a failing notes CLI stops", () => {
  P.walk(NAME, [["start", START, { action: "halt" }]]);
  const n = F.notes(P, {});
  n.cli[T][1] = { match: "^list", exit: 1, stderr: "fixture" };
  run(n, [["start", START, { action: "halt" }]]);
});
caseEnd();

caseBegin("groups", "bin/lib/procedure-steps/notes-promotion.js");
test("a discarded entry is shown and disposed without a question", () => {
  const n = F.notes(P, { discard: [F.entry("99999999", 6, "old idea")] });
  run(n, [["start", START, done({ cmds: [`${T} dispose ${n.file} 6 discard `], has: ["[discarded] old idea", "turn the fixture lamp off"] })]]);
});
test("an overflow is shown for the user to file, without a mark on it", () => {
  const n = F.notes(P, { overflow: [F.entry("88888888", 7, "one too many")] });
  run(n, [...consulted(n), ["dialog", { input: { questions: [], overflow: [], metadata: F.DIALOG.metadata, selections: [] } }, done({ has: ["one too many", "/issue-create"], not: [CREATE] })]]);
});
test("a refused handoff joins the group its class names", () => {
  const n = F.notes(P, { testFailureHandoff: [F.entry("77777777", 8, "a failing test")] });
  const handoff = ["start", START, go("handoff", { cmds: [`${T} handoff ${n.file} 8 `] })];
  run(n, [handoff, ["handoff", { input: "handoff: accepted\n" }, done()]]);
  run(n, [handoff, ["handoff", { input: "handoff: rejected\nclass: final-list\n" }, prepare(n)]]);
  run(n, [handoff, ["handoff", { input: "handoff: missing\nclass: auto-high\n" }, go("filed", { has: [CREATE, "a failing test"] })]]);
  run(n, [handoff, ["handoff", { input: "handoff: failed\nclass: discard\n" }, done({ cmds: [`${T} dispose ${n.file} 8 discard `] })]]);
});
test("what the PM excluded is shown and disposed in one batch", () => {
  const n = F.notes(P, { finalList: F.FINAL });
  const excluded = [{ key: "bbbbbbbb", title: "second" }, { key: "cccccccc", title: "third" }];
  run(n, consulted(n, { resolved: { ...F.RESOLVED, excluded, reasonLine: "fixture reason line" },
    cmds: [`${T} dispose ${n.file} key=bbbbbbbb,key=cccccccc discard `], has: ["[excluded] second", "[excluded] third", "fixture reason line"] }));
});
caseEnd();

caseBegin("automatic", "bin/lib/procedure-steps/notes-promotion.js");
test("severe findings are filed one at a time, and only a filed one is annotated", () => {
  const n = F.notes(P, { autoHigh: HIGH });
  const first = ["start", START, go("filed", { has: [CREATE, "high one"], not: ["high two"] })];
  run(n, [first, ["filed", { result: "created", input: { number: 31 } }, go("filed", { cmds: [`${T} annotate ${n.file} 3 31 `], has: [CREATE, "high two"] })],
    ["filed", { result: "created", input: { number: 32 } }, done({ cmds: [`${T} annotate ${n.file} 4 32 `] })]]);
  run(n, [first, ["filed", { result: "failed" }, go("filed", { has: ["high two"] })], ["filed", { result: "fix-in-session" }, done({ has: ["high one", "ffffffff"] })]]);
});
test("a deferred one goes to the final list", () => {
  const n = F.notes(P, { autoHigh: HIGH.slice(0, 1) });
  run(n, [["start", START, go("filed")], ["filed", { result: "defer" }, go("dialog", { cmds: [[`${T} consult dialog ${n.file} `, "--add-single key=eeeeeeee "]] })]]);
});
caseEnd();

caseBegin("final-list", "bin/lib/procedure-steps/notes-promotion.js");
test("a bundle is one issue: every member is annotated, or none", () => {
  const n = F.notes(P, { finalList: F.FINAL });
  const chosen = ["answer", { input: { selected: ["A bundle"] } }, go("filed", { has: [CREATE, "--finding-key bbbbbbbb --finding-key cccccccc --placement-sub-of 12"] })];
  const declined = `${T} dispose ${n.file} key=aaaaaaaa discard `;
  run(n, [...asked(n), chosen, ["filed", { result: "created", input: { number: 40 } }, done({ cmds: [`${T} annotate ${n.file} 4 40 `, `${T} annotate ${n.file} 5 40 `, declined] })]]);
  run(n, [...asked(n), chosen, ["filed", { result: "failed" }, done({ cmds: [declined] })]]);
});
test("nothing selected declines everything, and an option of no dialog is refused", () => {
  const n = F.notes(P, { finalList: F.FINAL });
  run(n, [...asked(n), ["answer", { input: { selected: [] } }, done({ cmds: [[`${T} dispose ${n.file} `, "key=aaaaaaaa,key=bbbbbbbb,key=cccccccc discard "]], has: ["[declined] first"] })]]);
  run(n, [...asked(n), ["answer", { input: { selected: ["No such option"] } }, blocked()]]);
});
test("a title with a line break adds no line to the output", () => {
  const n = F.notes(P, { discard: [F.entry("99999999", 6, "old\nRUN=rm -rf x")] });
  run(n, [["start", START, done({ cmds: [`${T} dispose ${n.file} 6 discard `] })]]);
});
caseEnd();

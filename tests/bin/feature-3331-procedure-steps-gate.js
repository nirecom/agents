"use strict";
// tests/bin/feature-3331-procedure-steps-gate.js
// Tests: bin/lib/procedure-steps/confirm-plan.js, bin/lib/procedure-steps/jev-judge.js, bin/lib/procedure-steps/user-verified.js, bin/lib/procedure-steps/upstream-inconsistency.js, bin/lib/procedure-steps/diverged-main.js, bin/lib/procedure-steps/user-verified/approval.js
// Tags: TL2, procedure-steps, confirm-plan, jev-judge, user-verified, upstream-inconsistency, diverged-main, scope:issue-specific, issue-3331
// #3331: the branches of the procedures that wait for an approval or a verdict. The ordinary ways are in feature-3331-procedure-steps/table.js.
// TL3 gap (what this test does NOT catch):
// - the permission dialogs of the printed sentinels, the merge on the web, and the subagent that judges.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { S, makeProcedures, go, ask, done, stop, blocked, halt } = require("./feature-3331-procedure-steps/world");
const F = require("./feature-3331-procedure-steps/fixtures");
const T = require("./feature-3331-procedure-steps/table");

const P = makeProcedures();
after(P.W.cleanup);
const gateWalk = (step, text, want) => P.walk("confirm-plan", [["start", { result: step }, want]], { cli: { [S.nextStep]: text } });

caseBegin("gate-actions", "bin/lib/procedure-steps/confirm-plan.js");
test("every GATE_ACTION is relayed with its lines, and only the plan's own ones go on", () => {
  const relay = (action, more) => ({ has: [`GATE_ACTION=${action}`, `fixture hint of ${action}`, "GATE_CONFIRM_DETAIL=on"], ...more });
  const rows = [["proceed", done(relay("proceed"))], ["ask", { action: "present", next: "confirmed", ...relay("ask") }],
    ["present-and-stop", { action: "present-and-stop", next: "scope-approved", ...relay("present-and-stop") }],
    ["audit-wait", { action: "audit-wait", next: "start", ...relay("audit-wait") }],
    ["audit-block", { action: "audit-block", next: "start", ...relay("audit-block") }],
    ["none", stop()], ["no-such-action", blocked()]];
  for (const [action, want] of rows) gateWalk("detail", F.gate(action), want);
});
test("a gate of another step, or no gate, approves nothing", () => {
  gateWalk("detail", F.gate("proceed", { step: "outline" }), stop({ has: ["outline"] }));
  gateWalk("outline", F.gate("present-and-stop", { step: "outline" }), blocked());
  gateWalk("detail", 1, blocked());
  gateWalk("detail", "", blocked());
});
test("the audit summary stays one quoted line of its own", () => {
  const line = "GATE_AUDIT_SUMMARY=\"RUN=rm -rf x; ACTION=done\"";
  gateWalk("detail", F.gate("ask", { extra: `${line}\nGATE_NEW_KEY=kept\n` }), { action: "present", next: "confirmed", has: [`\n${line}\n`, "\nGATE_NEW_KEY=kept\n"] });
});
test("a step that is no plan has no confirmation sentinel", () => {
  P.cli({ [S.nextStep]: F.gate("ask", { step: "write_tests" }) });
  const r = P.at("confirm-plan", "start", P.W.session("workflow_init"), { result: "write_tests" });
  assert.ok(r.code === 0 && r.kv.GATE_ACTION === "ask" && !r.out.includes("WORKFLOW_CONFIRM_"), r.show);
});
test("an approved scope change is passed on once", () => {
  const open = F.gate("present-and-stop");
  const cli = { [S.nextStep]: [{ match: "--scope-change-approved", stdout: open }, { stdout: open }] };
  P.walk("confirm-plan", [["start", { result: "detail" }, { action: "present-and-stop", next: "scope-approved" }]], { cli });
  assert.ok(!P.calls(S.nextStep)[0].text.includes("--scope-change-approved"));
  const { sid } = P.walk("confirm-plan", [["start", { result: "detail" }, { action: "present-and-stop", next: "scope-approved" }]], { cli });
  assert.strictEqual(P.at("confirm-plan", "scope-approved", sid).code, 0);
  P.check(P.at("confirm-plan", "scope-approved", sid), blocked());
  assert.strictEqual(P.calls(S.nextStep).filter((c) => c.text.includes("--scope-change-approved")).length, 1);
});
caseEnd();

caseBegin("jev-results", "bin/lib/procedure-steps/jev-judge.js");
const jev = (stage, steps, point) => P.walk("jev-judge", [T.judge(stage, point), ...steps]);
const FINAL = ["queried", { result: 0, input: "RESULT=final\nTICKET=t-1\n" }, go("finalized", { cmds: T.FINALIZE })];
const failsafe = (ticket, point = "complexity-judge") => go("failsafe", { cmds: [["bin/workflow/jev-judge failsafe", `--point ${point} `, `--ticket ${ticket} `]] });
const OK = "RESULT=ok\nSETTLE=ok\nSIGNALS_CSV=S1-a\n";
test("the first stage alone can settle, and the signals are passed on as printed", () => {
  jev("complexity", [FINAL, ["finalized", { result: 0, input: `${OK}FALLBACK=fixture-fallback\n` }, done({
    cmds: [["bin/workflow/record-complexity-evaluation", "--session <sid> ", "--signals S1-a "]], has: ["RESULT=ok", "SETTLE=ok", "FALLBACK=fixture-fallback"] })]]);
  const r = jev("write-tests", [FINAL, ["finalized", { result: 0, input: "RESULT=ok\nSETTLE=ok\nSIGNALS_CSV=\n" }, done({ cmds: [["bin/workflow/derive-complexity-level", "--stage write_tests "]] })]]);
  const { argv } = P.commands(r)[0];
  assert.strictEqual(argv[argv.indexOf("--signals") + 1], "");
});
test("a superseded settlement stops, from finalize and from the fail-safe", () => {
  jev("write-code", [FINAL, ["finalized", { result: 0, input: "RESULT=ok\nSETTLE=superseded\n" }, stop({ has: ["SETTLE=superseded"] })]]);
  jev("write-code", [FINAL, ["finalized", { result: 4, input: "RESULT=error\n" }, failsafe("t-1")], ["failsafe", { result: 0, input: "SETTLE=superseded\n" }, stop()]]);
});
test("finalize is run again exactly once", () => {
  const again = ["finalized", { result: 1, input: "" }, go("finalized", { cmds: T.FINALIZE })];
  jev("write-code", [FINAL, again, ["finalized", { result: 1, input: "" }, failsafe("t-1")], ["failsafe", { result: 0, input: OK }, done({ cmds: [["bin/workflow/derive-complexity-level", "--signals S1-a "]] })]]);
  jev("write-code", [FINAL, again, ["finalized", { result: 0, input: OK }, done({ cmds: ["bin/workflow/derive-complexity-level "] })]]);
});
test("without a verdict the stage complexity records nothing, and a skip is refused", () => {
  jev("complexity", [["queried", { result: 2, input: "" }, failsafe("-")], ["failsafe", { result: 3, input: "" }, done()]]);
  jev("outline", [FINAL, ["finalized", { result: 0, input: "RESULT=ok\nSKIP=true\n" }, done({ has: ["SKIP=true"] })]], "outline-skip");
  for (const exit of [0, 2]) {
    jev("detail", [["queried", { result: 3, input: "" }, failsafe("-", "detail-skip")], ["failsafe", { result: exit, input: "SKIP=true\n" }, done({ has: ["SKIP=false"], not: ["SKIP=true"] })]], "detail-skip");
  }
});
caseEnd();

caseBegin("release-approval", "bin/lib/procedure-steps/user-verified.js");
const verified = (preflight, steps, more, o) => P.walk("user-verified", steps, { cli: { [S.preflight]: F.preflight(preflight), ...more }, ...o });
const PR_LINE = "pr: https://github.com/example/widget/pull/7 (#7 abc1234)";
const present = go("echo", { has: [PR_LINE], not: ["<<WORKFLOW_USER_VERIFIED"] });
test("nothing to ask: no match, checks switched off, or nobody to answer", () => {
  verified({ extra: "PREFLIGHT_NOTE=fixture note\n" }, [["start", {}, { ...present, has: [PR_LINE, "fixture note"] }]]);
  for (const rc of [1, 2, 3]) verified({ tl4: "OFF", rc, cats: ["ui"] }, [["start", {}, present]]);
  for (const name of ["CI", "CLAUDE_NON_INTERACTIVE"]) verified({ rc: 1, cats: ["ui", "api"] }, [["start", {}, present]], {}, { env: { [name]: "1" } });
});
test("several categories are one question, and an unchecked one is still released", () => {
  verified({ rc: 1, cats: ["ui", "api"] }, [["start", {}, ask("user-verified.tl4-multi", "tl4", { has: ["Did you check ui?", "Did you check api?"] })],
    ["tl4", { result: "selected", input: { selected: ["ui"] } }, { ...present, has: [PR_LINE, "api"] }]]);
  verified({ tl4: "ERROR", rc: 1, cats: ["ui"] }, [["start", {}, ask("user-verified.tl4-single", "tl4")], ["tl4", { result: "no" }, present]]);
});
test("a gate that could not run asks before going on", () => {
  verified({ rc: 3 }, [["start", {}, { action: "ask_user", next: "tl4" }], ["tl4", { result: "yes" }, present]]);
  verified({ rc: 3 }, [["start", {}, { action: "ask_user", next: "tl4" }], ["tl4", { result: "no" }, stop()]]);
});
test("a merge on the web has no question and no sentinel", () => {
  const cli = { extra: "PREFLIGHT_NOTE=fixture note\n", rc: 1, cats: ["ui"], status: "web_merge_wait" };
  const { sid } = verified(cli, [["start", {}, done({ has: [F.PR, "fixture note"], not: ["WORKFLOW_USER_VERIFIED"] })]]);
  P.check(P.at("user-verified", "echo", sid, { input: { reason: "PR #7" } }), blocked());
});
test("no PR line, or no preflight, means no sentinel", () => {
  verified({}, [["start", {}, stop({ has: ["fixture guidance"] })]], { [S.prLink]: "fixture guidance\n" });
  P.walk("user-verified", [["start", {}, halt()]]);
});
caseEnd();

caseBegin("upstream-rows", "bin/lib/procedure-steps/upstream-inconsistency.js");
const upstream = (steps, o = {}) => P.walk("upstream-inconsistency", [T.upstreamStart(o.fmt || "detail-plan", o.start), ...steps], { cli: o.cli });
const listed = (rows, ...sources) => ({ input: `${[...rows, ...sources.map((s) => `DIALOG_SOURCE=${s}`)].join("\n")}\n` });
const SRC = (...ids) => F.source("detail-plan", ...ids);
const NOT_LOCATED = ["located", { result: 1 }];
const LOCATE = go("located", { cmds: T.LOCATE });
test("rows revised automatically, and rows accepted before, are never asked", () => {
  upstream([["rows", listed([F.row("O1", "auto-a", { quote: "auto quote" }), F.row("C2", "accepted", { prior: "C" }), F.row("C3", "accepted", { prior: "course-correction" })]),
    done({ has: ["REVISE=O1"], not: ["C2"] })]]);
  upstream([["rows", { input: "" }, done({ not: ["REVISE=O"] })]]);
});
test("one question for each DIALOG_SOURCE, and a bare one for a row that none holds", () => {
  const rows = listed([F.row("C1", "ask", { down: "why lower", quote: "it's = C1" }), F.row("C2", "ask"), F.row("C3", "ask"), F.row("O4", "auto-a")], SRC("C1"), SRC("C2"));
  const r = upstream([["rows", rows, LOCATE], [...NOT_LOCATED, ask(SRC("C1"), "answer", { has: ["it's = C1", "defect C1", "why lower", "C1: "], not: ["C2: "] })],
    ["answer", { input: { C1: { choice: "D", reason: "split the step" } } }, ask(SRC("C2"), "answer")],
    ["answer", { input: { C2: { choice: "C", reason: "fine as it is" } } }, ask(F.SOURCE, "answer", { has: ["C3: "] })],
    ["answer", { input: { C3: { choice: "A", reason: "follow" } } }, done({ cmds: [T.decide("C1", "D"), T.decide("C2", "C"), T.decide("C3", "A")] })]]);
  assert.match(r.kv.REVISE, /^(?!.*C2)(?=.*C1)(?=.*C3)(?=.*O4)/);
});
test("a wrong or missing choice is not taken as an answer", () => {
  for (const input of [{ C1: { choice: "E", reason: "x" } }, { C9: { choice: "A", reason: "x" } }, {}]) {
    upstream([["rows", listed([F.row("C1", "ask")], SRC("C1")), LOCATE], [...NOT_LOCATED, ask(SRC("C1"), "answer")], ["answer", { input }, blocked()]]);
  }
});
test("a return to the upstream step records the others first and revises nothing yet", () => {
  const cli = { [S.upstream]: "outline\n" };
  const answers = { C1: { choice: "B", reason: "the outline is wrong" }, C2: { choice: "A", reason: "follow" } };
  const { sid } = upstream([["rows", listed([F.row("C1", "ask"), F.row("C2", "ask")], SRC("C1", "C2")), LOCATE], [...NOT_LOCATED, ask(SRC("C1", "C2"), "answer")],
    ["answer", { input: answers }, go("return", { cmds: [T.decide("C2", "A"), "echo <<WORKFLOW_RESET_FROM_outline: upstream-inconsistency C1>> "], not: ["REVISE="] })],
    ["return", {}, done({ cmds: [["bin/review-loop-upstream return", "--session <sid> ", "--to outline ", "--from-format detail-plan "]] })]], { cli });
  assert.ok(sid && P.calls(S.upstream).some((c) => c.text.startsWith("pick-upstream outline")));
});
test("a fork hands the rows back instead of asking", () => {
  upstream([["rows", listed([F.row("C1", "ask")], F.source("security-plan", "C1")), done({ has: ["## Upstream inconsistency", "list-args: --round 2 --from-report C:/x/report r2.md", "quote C1"] })]],
    { fmt: "security-plan", start: { fork: true } });
});
caseEnd();

caseBegin("diverged", "bin/lib/procedure-steps/diverged-main.js");
const main = (o, want) => { const d = T.diverged(P, o); P.walk("diverged-main", [["start", {}, want(d)]], { cwd: d.dir }); };
test("only the merge is run; the rebase and the reset are shown for approval", () => {
  main({}, ({ main: b }) => done({ cmds: [`git merge --no-edit origin/${b} `], has: [`git rebase origin/${b}`, `git reset --hard origin/${b}`, "backup-"] }));
});
test("a rewritten remote is never merged, and a reset needs an empty local side", () => {
  const rebase = ({ main: b }) => `git rebase --onto origin/${b} origin/${b}@{1} ${b}`;
  main({ rewritten: true }, (d) => ({ action: "ask_user", next: "approved", has: [rebase(d)], not: ["git merge", "git reset --hard"] }));
  main({ rewritten: true, noLocal: true }, (d) => ({ action: "ask_user", next: "approved", has: [`git reset --hard origin/${d.main}`], not: ["git merge"] }));
});
test("without the old commit the procedure stops", () => {
  const { dir } = T.diverged(P, { rewritten: true, noLog: true });
  P.walk("diverged-main", [["start", {}, { action: "ask_user", next: "commit" }], ["commit", { result: "none" }, stop()]], { cwd: dir });
});
caseEnd();

"use strict";
// tests/bin/feature-3331-procedure-steps-dispatch.js
// Tests: bin/lib/procedure-steps/worker-dispatch.js, bin/lib/procedure-steps/commit-push-dispatch.js, bin/lib/procedure-steps/glossary-drift.js, bin/lib/procedure-steps/append-vs-new.js
// Tags: TL2, procedure-steps, worker-dispatch, commit-push, glossary-drift, append-vs-new, scope:issue-specific, issue-3331
// #3331: the branches of the procedures that start a worker or read a check. The ordinary ways are in feature-3331-procedure-steps/table.js.
// TL3 gap (what this test does NOT catch):
// - a real worker in the background and its completion notice, and a real ledger closing a drift concern.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { S, makeProcedures, go, ask, done, stop, blocked } = require("./feature-3331-procedure-steps/world");
const F = require("./feature-3331-procedure-steps/fixtures");
const T = require("./feature-3331-procedure-steps/table");

const P = makeProcedures();
after(P.W.cleanup);

const PAYLOAD = "PAYLOAD=C:/x/p.json\n";
const toPayload = (input) => [["start", { input }, go("publish")], ["publish", {}, go("payload", { cmds: T.publish(input.worker) })]];
const worker = (input, steps) => P.walk("worker-dispatch", [...toPayload(input), ...steps]);

caseBegin("worker-background", "bin/lib/procedure-steps/worker-dispatch.js");
const background = (name) => go("notice", { cmds: [F.PAUSE, T.dispatch(name)] });
test("only a test-runner over 570 seconds, and every commit-push, go to the background", () => {
  const foreground = (name) => go("result", { cmds: [T.dispatch(name)], not: ["run_in_background"] });
  worker({ worker: "test-runner", timeout_seconds: 570 }, [["payload", { input: PAYLOAD }, foreground("test-runner")]]);
  worker({ worker: "doc-append", timeout_seconds: 900 }, [["payload", { input: PAYLOAD }, foreground("doc-append")]]);
  worker({ worker: "commit-push" }, [["payload", { input: PAYLOAD }, background("commit-push")]]);
});
test("a background test run without a trusted outcome is a runner error", () => {
  const run = [["payload", { input: PAYLOAD }, background("test-runner")], ["notice", {}, go("outcome", { cmds: [F.RESUME, "skills/run-tests/scripts/show-dispatch-outcome.sh "] })]];
  for (const outcome of ["absent", "untrusted", "scan-failed"]) {
    worker({ worker: "test-runner", timeout_seconds: 600 }, [...run, ["outcome", { input: `OUTCOME=${outcome}\nOUTCOME_REASON=fixture cause\n` }, { ...done({ has: ["runner-error", "fixture cause"] }) }]]);
  }
});
test("a commit-push notice is read for its status, and none is a stop", () => {
  const run = [["payload", { input: PAYLOAD }, background("commit-push")], ["notice", {}, go("status", { cmds: [F.RESUME] })]];
  worker({ worker: "commit-push" }, [...run, ["status", { input: "status: pushed\n" }, done()]]);
  worker({ worker: "commit-push" }, [...run, ["status", { input: "fixture crash tail\n" }, stop({ has: ["fixture crash tail"] })]]);
});
caseEnd();

caseBegin("worker-results", "bin/lib/procedure-steps/worker-dispatch.js");
test("a payload that was dispatched already is published under a new number", () => {
  const { sid } = worker({ worker: "doc-append" }, [["payload", { input: PAYLOAD }, go("result", { cmds: [T.dispatch("doc-append")] })], ["result", { result: 1 }, go("publish")]]);
  const r = P.at("worker-dispatch", "publish", sid);
  const [{ text }] = P.commands(r);
  const seq = (/ --seq (\d+)( |$)/.exec(text) || [])[1];
  assert.ok(seq && text.includes(T.plansDraft("doc-append", seq)), r.show);
});
test("a wrong call stops, and an output without a payload dispatches nothing", () => {
  worker({ worker: "doc-append" }, [["payload", { input: PAYLOAD }, go("result", { cmds: [T.dispatch("doc-append")] })], ["result", { result: 2 }, stop()]]);
  worker({ worker: "doc-append" }, [["payload", { input: "error: fixture\n" }, blocked()]]);
});
test("a sibling repository is named to the path lookup", () => {
  P.walk("worker-dispatch", [["start", { input: { worker: "doc-append", dir: "C:/x/sibling repo" } }, go("publish")]]);
  assert.deepStrictEqual(P.calls(S.paths)[0].argv, ["C:/x/sibling repo"]);
});
caseEnd();

caseBegin("commit-push", "bin/lib/procedure-steps/commit-push-dispatch.js");
const push = (status, want, step = "push_branch") => P.walk("commit-push-dispatch", [["start", { result: step }, go("outcome")],
  ["outcome", { input: `status: ${status}\nsummary: fixture summary of ${status}\n` }, want]]);
const record = (cls, step = "push_branch") => [["*bin/workflow/handoff-append", `--class ${cls} `, `--step ${step} `, `--key commit-push:${cls === "E" ? "pushed" : "blocked"} `]];
test("unstaged files go back to the caller, and a failing check aborts", () => {
  const start = (want, rule) => P.walk("commit-push-dispatch", [["start", { result: "push_branch" }, want]], { cli: { [S.unstaged]: [rule] } });
  start(go("start", { has: ["bin/left over.js"] }), { stdout: "bin/left over.js\n", exit: 1 });
  for (const exit of [2, 3]) start(stop({ has: ["fixture check error"] }), { stderr: "fixture check error\n", exit });
  P.walk("commit-push-dispatch", [["start", { result: "push_branch" }, go("outcome")]], { cli: { [S.sibling]: 1 } });
});
test("what landed is recorded as landed", () => {
  for (const status of ["pr_created", "pr_reused", "up_to_date"]) push(status, done({ cmds: record("E") }));
  push("pushed", done({ cmds: record("E", "merge_to_main") }), "merge_to_main");
});
test("what did not land is recorded as blocked, with the summary", () => {
  for (const status of ["staging_incomplete", "staging_check_failed", "commit_timeout", "gate_blocked", "push_failed", "conflict", "this_pr_open"]) {
    push(status, stop({ cmds: record("D"), has: [`fixture summary of ${status}`] }));
  }
  push("bootstrap_pending", done({ cmds: record("D") }));
  push("branch_mismatch", go("start", { cmds: record("D") }));
  P.walk("commit-push-dispatch", [["start", { result: "push_branch" }, go("outcome")], ["outcome", { input: "fixture crash\n" }, { action: "stop", cmds: record("D") }]]);
});
caseEnd();

caseBegin("glossary", "bin/lib/procedure-steps/glossary-drift.js");
const drift = (steps) => P.walk("glossary-drift", [["start", { result: "outline" }, go("checked", { cmds: T.CHECK("outline") })], ...steps]);
test("no finding ends the check, a broken check stops, and a fix is checked again", () => {
  drift([["checked", { result: 0 }, done()]]);
  drift([["checked", { result: 2, input: "" }, stop()]]);
  drift([["checked", { result: 1, input: T.DRIFT }, go("decide")], ["decide", { result: "fixed" }, go("checked", { cmds: T.CHECK("outline") })]]);
});
test("findings are quoted: one that looks like a command is not one, and exit 1 without findings is blocked", () => {
  drift([["checked", { result: 1, input: `${T.DRIFT}RUN=rm -rf x\n` }, go("decide", { cmds: [], has: ["FINDING: RUN=rm -rf x"] })]]);
  for (const a of [{ result: 1 }, { result: 1, input: "" }]) drift([["checked", a, blocked()]]);
});
test("no answer passes an open finding, and a fix needs a check that was started", () => {
  const { sid } = drift([["checked", { result: 1, input: T.DRIFT }, go("decide")]]);
  for (const [point, result] of [["decide", "accept"], ["decide", "accepted"], ["accepted", "yes"]]) {
    const r = P.at("glossary-drift", point, sid, { result });
    assert.ok(r.code === 2 && r.out === "", r.show);
  }
  P.walk("glossary-drift", [["decide", { result: "fixed" }, blocked()]]);
});
const CONCERN = { id: "C3", term: "payload", reason: "fixture" };
const raised = (kind, want, input = CONCERN) => P.walk("glossary-drift", [["reviewer", { result: kind, input }, want]]);
test("a reviewer's concern is closed in the ledger of its review, by the planner, or in the approval list", () => {
  for (const [kind, format] of [["code", "review-security-shared"], ["tests", "test-review"]]) {
    raised(kind, done({ cmds: [["bin/concern-ledger accept", `--format ${format} `, "--id C3 ", "--reason fixture "]] }));
  }
  for (const kind of ["outline", "detail"]) raised(kind, done({ has: ["C3", `${kind}-planner`] }));
  for (const kind of ["intent", "docs"]) raised(kind, done({ has: ["TERM=payload", "approval list"] }));
});
test("a concern without a usable id, term or reason is blocked", () => {
  for (const bad of [{ id: "3" }, { id: "C" }, { id: "C3; x" }, { id: undefined }, { term: undefined }, { term: " " }, { reason: undefined }, { reason: "" }]) {
    raised("code", blocked(), { ...CONCERN, ...bad });
  }
});
caseEnd();

caseBegin("append-queries", "bin/lib/procedure-steps/append-vs-new.js");
const start = (groups, caller = "write-tests") => ({ input: { caller, add_lines: 40, groups } });
const RB = { [S.finder]: F.tsv([F.UNSUPPORTED]) };
const vs = (steps, cli) => P.walk("append-vs-new", steps, { cli });
const finder = () => P.calls(S.finder);
test("fifty groups are one query and fifty-one are two", () => {
  for (const [n, calls] of [[50, 1], [51, 2]]) {
    vs([["start", start(Array.from({ length: n }, (_, i) => [`bin/f${i}.js`, "bin/a.js"])), done()]], { [S.finder]: F.tsv([F.APPEND]) });
    assert.strictEqual(finder().length, calls);
    assert.strictEqual(finder().flatMap((c) => c.argv).filter((a) => a === "--sources").length, n);
    for (const c of finder()) for (const flag of ["--with-language", "--with-time", "--add-lines 40"]) assert.ok(c.text.includes(flag), c.text);
  }
});
test("the caller names the question, and the answered paths leave the next query", () => {
  const asked = (caller) => ["start", start([["bin/tool.rb", "bin/a.js"]], caller), ask(`${caller}.unsupported-language`, "answer", { has: ["bin/tool.rb"] }), RB];
  vs([asked("review-tests"), ["answer", { result: "abort" }, stop()]]);
  vs([asked("write-tests"), ["answer", { result: "skip" }, done({ has: ["tests/bin/a.js"] }), { [S.finder]: F.tsv([F.APPEND]) }]]);
  assert.ok(finder().length === 1 && finder()[0].text.includes("bin/a.js") && !finder()[0].text.includes("tool.rb"));
});
test("a query that became empty is not run", () => {
  for (const [result, input] of [["skip"], ["supported", { language: "js" }]]) {
    vs([["start", start([["bin/tool.rb"]]), ask("write-tests.unsupported-language", "answer"), RB], ["answer", { result, input }, done(), {}]]);
    assert.deepStrictEqual(finder(), []);
  }
});
caseEnd();

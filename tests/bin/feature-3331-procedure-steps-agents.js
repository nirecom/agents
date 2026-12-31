"use strict";
// tests/bin/feature-3331-procedure-steps-agents.js
// Tests: bin/lib/procedure-steps/detail-planner.js, bin/lib/procedure-steps/outline-planner.js, bin/lib/procedure-steps/web-researcher.js, bin/lib/procedure-steps/security-scanner.js, bin/lib/procedure-steps/file-investigation.js, bin/lib/procedure-steps/issue-create-survey.js, bin/lib/procedure-steps/supervisor-alert.js
// Tags: TL2, procedure-steps, planner, web-researcher, security-scanner, issue-create-survey, supervisor, scope:issue-specific, issue-3331
// #3331: the branches of the procedures a subagent follows. A subagent cannot ask, so every want here is
// something other than ask_user. The ordinary ways are in feature-3331-procedure-steps/table.js.
// TL3 gap (what this test does NOT catch):
// - the subagents themselves, codex behind supervisor-findings-codex, and real search results.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { S, makeProcedures, go, done, stop, blocked } = require("./feature-3331-procedure-steps/world");
const { proposal, ALERT, alertStart } = require("./feature-3331-procedure-steps/table");

const P = makeProcedures();
after(P.W.cleanup);

caseBegin("detail-research", "bin/lib/procedure-steps/detail-planner.js");
test("the full form names the files, and research is asked for twice at most", () => {
  const full = ["start", { result: "full" }, go("draft", { has: ["Files to modify"] })];
  for (const used of [0, 1]) P.walk("detail-planner", [full, ["draft", { result: "needs-research", input: { research_used: used } }, done({ has: ["NEEDS_RESEARCH", "skill: deep-research"] })]]);
  P.walk("detail-planner", [full, ["draft", { result: "needs-research", input: { research_used: 2 } }, stop({ not: ["NEEDS_RESEARCH"] })]]);
  P.walk("detail-planner", [full, ["draft", { result: "needs-research" }, blocked()]]);
});
caseEnd();

caseBegin("outline-alternatives", "bin/lib/procedure-steps/outline-planner.js");
test("several approaches need no justification for one", () => {
  P.walk("outline-planner", [["start", {}, go("choose")], ["choose", { result: "alternatives" }, done({ has: ["DELIVERY_PLAN"], not: ["SINGLE_APPROACH_JUSTIFIED"] })]]);
});
caseEnd();

caseBegin("research-status", "bin/lib/procedure-steps/web-researcher.js");
test("failed queries make the report partial, and no source makes it failed", () => {
  const finish = (o, want) => P.walk("web-researcher", [["finish", { input: { queries: 4, failed_queries: 0, sources: 6, report: "C:/x/r.md", ...o } }, done(want)]]);
  finish({ failed_queries: 1 }, { has: ["STATUS=partial", "C:/x/r.md"] });
  finish({ failed_queries: 4, sources: 0 }, { has: ["STATUS=failed", "ARTIFACT_PATH=(none)"], not: ["C:/x/r.md"] });
});
caseEnd();

caseBegin("scanner-input", "bin/lib/procedure-steps/security-scanner.js");
test("unreadable input is no clean result", () => {
  P.walk("security-scanner", [["start", { result: "unreadable" }, stop()]]);
  P.walk("security-scanner", [["start", { result: "readable" }, go("report")], ["report", { result: "none" }, done({ has: ["(none)"] })]]);
});
// bj_reconcile_version of bin/lib/codex-review-loop/journal-gate.sh reads this line back; without it the version is `unknown`.
for (const result of ["none", "findings"]) {
  test(`a report with ${result} ends with the version of the threat boundary, in a section of its own`, () => {
    const r = P.walk("security-scanner", [["start", { result: "readable" }, go("report")], ["report", { result }, done()]]);
    const echo = r.steps.filter((s) => /boundary.version/i.test(s));
    assert.strictEqual(echo.length, 1, r.show);
    for (const part of ["`boundary_version_echo`", "end the reply with a `## Boundary Version` section whose last line is `BOUNDARY_VERSION: <v>`", "the `Version:` value of the `## Threat boundary` section"]) {
      assert.ok(echo[0].includes(part), `missing: ${part}\n${r.show}`);
    }
    assert.ok(!echo[0].includes("Concern Delta"), r.show);
  });
}
caseEnd();

caseBegin("investigation-ends", "bin/lib/procedure-steps/file-investigation.js");
test("each look ends as soon as it is clear, and the last one ends anyway", () => {
  const looks = ["files", "log", "history", "archive"];
  const upTo = (n) => looks.slice(0, n).map((at, i) => [at, { result: "unclear" }, go(looks[i + 1])]);
  for (let n = 0; n < 3; n++) P.walk("file-investigation", [["start", {}, go("files")], ...upTo(n), [looks[n], { result: "clear" }, done()]]);
  P.walk("file-investigation", [["start", {}, go("files")], ...upTo(3), ["archive", { result: "unclear" }, stop()]]);
});
caseEnd();

caseBegin("survey-search", "bin/lib/procedure-steps/issue-create-survey.js");
const words = { input: { kw: ["alpha", "beta", "gamma"], st: ["delta", "epsilon", "zeta"] } };
const SEARCH = go("hits", { cmds: "gh issue list " });
const survey = (steps, more) => P.walk("issue-create-survey", [["start", { input: { ...proposal, ...more } }, go("search")], ["search", words, SEARCH], ...steps]);
test("the searches are printed for the transcript, all in the named repository", () => {
  const texts = P.commands(survey([])).map((c) => c.text);
  assert.ok(texts.every((t) => t.includes("--repo example/widget")), texts.join("\n"));
  const has = (...parts) => assert.ok(texts.some((t) => parts.every((p) => ` ${t} `.includes(p))), `${parts.join(" + ")}\n${texts.join("\n")}`);
  for (const state of ["all", "closed"]) for (const w of ["alpha beta gamma", "delta epsilon zeta"]) has(`--state ${state} `, "--limit 50 ", `--search ${w} `);
  has("--state open ", "--limit 200 ", "--search created:>=20");
  has("--state open ", "--limit 50 ", "--search delta epsilon zeta ");
});
test("an empty search is retried three times and no more", () => {
  const empty = { input: { numbers: [] } };
  const retry = [["hits", empty, go("search")], ["search", words, SEARCH]];
  survey([...retry, ...retry, ...retry, ["hits", empty, done({ has: ["STATUS=no_candidates"] })]]);
  // The issues this session closes are inspected even when the search finds none.
  survey([...retry, ...retry, ...retry, ["hits", empty, go("relations", { cmds: ["gh issue view 90 ", "bin/github-issues/candidate-relations.sh example/widget 90 "] })]], { closes_issues: [90] });
});
test("twenty-five hits are inspected, and the issues being closed beside them", () => {
  const numbers = Array.from({ length: 26 }, (_, i) => i + 1);
  const seen = (r) => P.commands(r).map((c) => (/^gh issue view (\d+) /.exec(c.text) || [])[1]).filter(Boolean).map(Number);
  const hits = (list, closes) => {
    const { sid } = survey([], { closes_issues: closes });
    return seen(P.at("issue-create-survey", "hits", sid, { input: { numbers: list } }));
  };
  assert.deepStrictEqual(hits(numbers.slice(0, 25), []), numbers.slice(0, 25));
  assert.deepStrictEqual(hits(numbers, [90]).sort((a, b) => a - b), [...numbers.slice(0, 25), 90]);
  assert.deepStrictEqual(hits([5, 90], [90]).sort((a, b) => a - b), [5, 90]);
});
test("the exit code of the relations names their mode", () => {
  const relations = go("relations", { cmds: ["gh issue view 21 ", "bin/github-issues/candidate-relations.sh "] });
  for (const [exit, mode] of [[3, "partial"], [4, "unavailable"]]) {
    survey([["hits", { input: { numbers: [21] } }, relations], ["relations", { result: exit }, go("artifact", { has: [`RELATIONS_MODE=${mode}`] })]]);
  }
  const { sid } = survey([["hits", { input: { numbers: [21] } }, relations], ["relations", { result: 0 }, go("artifact")]]);
  P.check(P.at("issue-create-survey", "artifact", sid, { file: "C:/x/not there.json" }), { action: "halt" });
});
caseEnd();

caseBegin("alert-branches", "bin/lib/procedure-steps/supervisor-alert.js");
const alert = (steps, o = {}) => P.walk("supervisor-alert", [["start", { input: { ...alertStart, ...o.start } }, go("codex", { cmds: "bin/supervisor-findings-codex " })], ...steps], { cli: o.cli });
test("a failed codex, or a success without its file, ingests nothing", () => {
  alert([["codex", { input: "STATUS: FAILED\n" }, go("findings")], ["findings", { input: [] }, go("finalize")]]);
  alert([["codex", { input: "STATUS: SUCCESS\n" }, go("findings")]]);
});
test("every severity is written, and a failed verification stops", () => {
  const codex = ["codex", { input: "STATUS: SKIPPED\n" }, go("findings")];
  for (const verdict of ["error", "warning", "null"]) {
    alert([codex, ["findings", { input: [] }, go("finalize")], ["finalize", { result: verdict }, go("verified", { cmds: [[ALERT, `--cumulative-severity ${verdict} `, "--set-alert-phase done "], "bin/supervisor-finalize-verify "] })],
      ["verified", { result: 1 }, stop()]]);
  }
});
test("a session without its id, or an ended one, is reviewed from the transcript", () => {
  const start = (o, want, cli) => P.walk("supervisor-alert", [["start", { input: { ...alertStart, ...o } }, want]], { cli });
  start({ wsid: "UNAVAILABLE" }, go("findings", { cmds: [[ALERT, "--finding-categories env ", "--finding-severity warning ", "--session-id eff-1 "]], has: [alertStart.transcript] }));
  assert.deepStrictEqual(P.calls(S.active), []);
  start({}, go("findings", { has: [alertStart.transcript], not: ["wf-1-detail.md"] }), { [S.active]: [{ exit: 1 }] });
});
caseEnd();

const inline = (name, point, sid, value, more = []) => Object.assign(
  P.run([name, "--at", point, "--session", sid, "--input-json", JSON.stringify(value), ...more]), { sid });
const refused = (r, why) => {
  assert.strictEqual(r.code, 2, r.show);
  assert.strictEqual(r.out, "", r.show);
  assert.match(r.err, why, r.show);
};

caseBegin("alert-inline-input", "bin/lib/procedure-steps/supervisor-alert.js");
test("the whole review goes through on arguments alone", () => {
  P.cli();
  const sid = P.W.session("workflow_init");
  P.check(inline("supervisor-alert", "start", sid, alertStart), go("codex", { cmds: "bin/supervisor-findings-codex " }));
  P.check(inline("supervisor-alert", "codex", sid, "STATUS: SKIPPED\n"), go("findings"));
  P.check(inline("supervisor-alert", "findings", sid, [{ categories: "intent", severity: "error", detail: "first" }]),
    go("finalize", { cmds: [[ALERT, "--finding-severity error ", "--finding-detail first ", "--session-id eff-1 "]] }));
  P.check(P.at("supervisor-alert", "finalize", sid, { result: "error" }),
    go("verified", { cmds: [[ALERT, "--cumulative-severity error ", "--session-id eff-1 "], "bin/supervisor-finalize-verify "] }));
  P.check(P.at("supervisor-alert", "verified", sid, { result: 0 }), done());
});
test("--input and --input-json together are a usage error", () => {
  P.cli();
  const sid = P.W.session("workflow_init");
  refused(inline("supervisor-alert", "start", sid, alertStart, ["--input", P.inputFile(alertStart)]), /exclude each other/);
});
caseEnd();

caseBegin("inline-input-undeclared", "bin/lib/procedure-steps/web-researcher.js");
test("a module that does not declare it refuses --input-json", () => {
  P.cli();
  const sid = P.W.session("workflow_init");
  const report = { queries: 4, failed_queries: 0, sources: 6, report: "C:/x/r.md" };
  refused(inline("web-researcher", "finish", sid, report), /bad arguments/);
  P.check(P.at("web-researcher", "finish", sid, { input: report }), done());
});
caseEnd();

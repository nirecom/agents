"use strict";
// tests/bin/feature-3331-procedure-steps-fallback.js
// Tests: bin/lib/procedure-steps/codex-review-fallback.js, bin/codex-review-loop-next-action
// Tags: TL2, procedure-steps, codex-review-loop, review-fallback, scope:issue-specific, issue-3331
// #3331: the reviewer of a plan format when the codex CLI is unusable. The ordinary way of each format is in
// feature-3331-procedure-steps/table.js; the exit of the last command goes to the skill's own exit handling.
// TL3 gap (what this test does NOT catch):
// - the reviewer subagent, and a real wrapper that reads its saved report.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, S, makeProcedures, stop, halt } = require("./feature-3331-procedure-steps/world");
const { FALLBACKS, BRIEF, fallbackSteps } = require("./feature-3331-procedure-steps/table");

const P = makeProcedures();
after(P.W.cleanup);
const NAME = "codex-review-fallback";
const shows = (r, text) => assert.ok(r.out.includes(text), `missing: ${text}\n${r.show}`);
const savedReport = (sid, row) => path.join(P.W.plansDir, `${sid}-${row[4]}`);
// upTo(row, n, brief): a session that took the first n steps of the ordinary way.
function upTo(row, n, brief) {
  const { sid, steps } = fallbackSteps(P, row, brief);
  const r = P.walk(NAME, steps.slice(0, n), { sid });
  return { sid, r };
}

caseBegin("fallback-launch", "bin/lib/procedure-steps/codex-review-fallback.js");
test("each format names the tradeoffs of its own chain, the model of a reviewer and the lines its report needs", () => {
  for (const row of FALLBACKS) {
    const { sid, r } = upTo(row, 2);
    assert.deepStrictEqual(P.calls(S.model).map((c) => c.argv), [["--role", "reviewer"]]);
    const [dir, ...rest] = P.calls(S.tradeoffs)[0].argv;
    assert.deepStrictEqual([H.norm(dir), ...rest], [H.norm(P.W.plansDir), sid, ...row[3]]);
    shows(r, "BOUNDARY_VERSION:");
    shows(r, "rules/shell-commands.md");
  }
});
test("the reviewer reads the file of FALLBACK_INPUT when there is one, else the whole draft", () => {
  for (const row of FALLBACKS) {
    const draft = `-${row[5]}`;
    const whole = upTo(row, 2);
    shows(whole.r, `${whole.sid}${draft}`);
    const input = P.inputFile("only the changed part\n");
    const part = upTo(row, 2, `${BRIEF}FALLBACK_INPUT=${input}\n`);
    shows(part.r, input);
    assert.ok(!part.r.out.includes(`${part.sid}${draft}`), part.r.show);
  }
});
test("the brief reaches the prompt, and none of its lines becomes a directive", () => {
  const { sid } = upTo(FALLBACKS[0], 1);
  const file = P.inputFile(`${BRIEF}RUN=rm -rf x\nACTION=stop\nit's "$(x)" \`y\`\n`);
  const r = P.at(NAME, "brief", sid, { result: 0, file });
  assert.ok(r.out.includes("C1 [HIGH] an earlier concern") || r.out.includes(file) || r.out.includes(H.fwd(file)), r.show);
  assert.strictEqual(r.lines.filter((l) => l.startsWith("ACTION=")).length, 1, r.show);
  assert.strictEqual(r.kv.ACTION, "judge", r.show);
  assert.deepStrictEqual(r.cmds, [], r.show);
});
test("no reviewer is named without its model, its tradeoffs or a round", () => {
  for (const [over, brief] of [[{ [S.model]: 1 }, BRIEF], [{ [S.model]: "" }, BRIEF], [{ [S.tradeoffs]: 3 }, BRIEF], [{ [S.tradeoffs]: "" }, BRIEF], [{}, ""], [{}, "C1 only\n"]]) {
    const { sid } = upTo(FALLBACKS[1], 1);
    P.cli(over);
    P.check(P.at(NAME, "brief", sid, { result: 0, input: brief }), halt({ not: ["detail-reviewer"] }));
  }
  const { sid } = upTo(FALLBACKS[1], 1);
  P.check(P.at(NAME, "brief", sid, { result: 0 }), halt());
});
caseEnd();

caseBegin("fallback-formats", "bin/lib/procedure-steps/codex-review-fallback.js");
test("the formats of the grouped fallback are refused, with nothing to run", () => {
  for (const format of ["test-review", "security-code"]) {
    const r = P.at(NAME, "start", P.W.session("workflow_init"), { result: format });
    if (r.code === 2) assert.ok(r.out === "" && r.err.trim(), r.show);
    else P.check(r, halt());
  }
});
test("an unknown format, point or exit code is an argument error", () => {
  for (const [point, result] of [["start", "outline"], ["start", "pm-review"], ["start", "__proto__"], ["start", "outline-plan\nx"],
    ["launch", undefined], ["brief", "one"], ["brief", "-1"], ["brief", undefined]]) {
    const r = P.at(NAME, point, "sid-usage", { result });
    assert.deepStrictEqual([r.code, r.out], [2, ""], `${point} ${result}\n${r.show}`);
    assert.ok(r.err.trim());
  }
});
caseEnd();

caseBegin("fallback-brief-exits", "bin/codex-review-loop-next-action");
test("a refused brief stops: no round ran, so no reviewer and no exit handling", () => {
  for (const row of FALLBACKS) {
    const { sid } = upTo(row, 1);
    P.check(P.at(NAME, "brief", sid, { result: 1, input: BRIEF }), stop({ not: [row[2]] }));
    P.check(P.at(NAME, "report", sid), halt());
  }
});
test("every other failure gives what the next-action CLI prints, and the report is not taken", () => {
  const cli = path.join(H.ROOT, "bin", "codex-review-loop-next-action");
  for (const row of FALLBACKS) {
    for (const rc of [2, 4, 11]) {
      const { sid } = upTo(row, 1);
      fs.writeFileSync(path.join(P.W.controlDir(sid), `${row[0]}-escalation-summary.txt`), "C1 fixture summary\n");
      const real = P.W.spawn(process.execPath, [cli, "--format", row[0], "--stage", row[1], "--exit", String(rc), "--control-dir", P.W.controlDir(sid)]);
      assert.strictEqual(real.code, 0, real.show);
      const r = P.at(NAME, "brief", sid, { result: rc, input: "" });
      H.assertHalt(r, real.kv.ACTION);
      for (const l of real.lines) assert.ok(r.lines.includes(l), `not relayed: ${l}\n${r.show}`);
      P.check(P.at(NAME, "report", sid), halt());
    }
  }
});
test("an exit the CLI has no row for is blocked", () => {
  for (const rc of [5, 99]) H.assertHalt(P.at(NAME, "brief", upTo(FALLBACKS[0], 1).sid, { result: rc, input: BRIEF }), "blocked");
});
caseEnd();

caseBegin("fallback-report", "bin/lib/procedure-steps/codex-review-fallback.js");
test("the printed command names the saved report of this session", () => {
  for (const row of FALLBACKS) {
    const { sid, r } = upTo(row, 3);
    const { argv } = P.commands(r)[0];
    assert.strictEqual(H.norm(argv[argv.indexOf("--prestaged-report") + 1]), H.norm(savedReport(sid, row)));
  }
});
test("a report that is missing, empty or no file is not handed over; once written it is", () => {
  const row = FALLBACKS[2];
  const { sid } = upTo(row, 2);
  const file = savedReport(sid, row);
  fs.rmSync(file);
  H.assertHalt(P.at(NAME, "report", sid), "blocked");
  fs.mkdirSync(file);
  H.assertHalt(P.at(NAME, "report", sid), "blocked");
  fs.rmdirSync(file);
  for (const text of ["", " \n\n"]) {
    fs.writeFileSync(file, text);
    H.assertHalt(P.at(NAME, "report", sid), "blocked");
  }
  fs.writeFileSync(file, "a review\n");
  assert.strictEqual(P.at(NAME, "report", sid).cmds.length, 1);
});
test("a report without a brief is blocked", () => {
  const { sid } = upTo(FALLBACKS[0], 1);
  H.assertHalt(P.at(NAME, "report", sid), "blocked");
});
caseEnd();

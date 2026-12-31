"use strict";
// tests/skills/feature-3331-drivers-review-tests.js
// Tests: skills/review-tests/scripts/review-tests-driver.js, skills/review-tests/scripts/review-tests-driver, bin/lib/skill-driver/frame.js
// Tags: TL2, review-tests, skill-driver, directive-output, review-gate, workflow-sentinel, scope:issue-specific, issue-3331
// TL3 gap (what this test does NOT catch):
// - a real codex round started by the printed command
// - the fork whose last line the main conversation really runs
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
// The exits of the wrapper, the fallback and the triage: feature-3331-drivers-review-tests-exit.js.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { H, FALLBACK, makeReview, value } = require("./feature-3331-drivers-review-tests/parts");

const K = makeReview();
const { W, at, stubs, fresh, started, exit } = K;
after(W.cleanup);

// Assumed points: start [--input <the fallback-report file>] | judged --input {gaps:[number of the JUDGE row]} |
// exit --result <rc of the wrapper> --input <its stdout> | report. The other points: the -exit file.
const HIGH = ["HIGH=missed-append-target tests/a.js | tests/b.js", "HIGH=coverage-uncovered-language bin/a.sh | bash"];
const JUDGE = ["one", "two", "three"].map((n) => `JUDGE=dup-group-keep pointer=skills/_shared/test-design/append-vs-new.md row=${n}`);
const QUIET = ["ADVISORY=heavy-warn tests/c.js | 310", "NOTE=HEAVY-SKIP: no ledger"];
const shown = (r, text) => assert.ok(`${r.out}${r.err}`.includes(text), `not shown: ${text}\n${r.show}`);
// tells(r, point, args): a STEP of r names the call of that point, so the next call here is one the output asked for.
const tells = (r, point, ...args) => assert.ok(r.steps.some((s) => s.includes(`--at ${point} --session `) && args.every((a) => s.includes(a))),
  `no STEP names --at ${point} ${args.join(" ")}\n${r.show}`);
const tellsExit = (r) => tells(r, "exit", "--result ", "--input ");

caseBegin("review-tests-normal-path", "skills/review-tests/scripts/review-tests-driver.js");
test("the start runs gate, selection and assembly and prints only the review", () => {
  const sid = fresh();
  const r = at(sid, "start");
  K.assertReview(r, sid);
  tellsExit(r);
  assert.strictEqual(r.kv.SCOPE, "full", r.show);
  shown(r, "fixture-reason");
  assert.deepStrictEqual([stubs.gate, stubs.select, stubs.assemble].map((s) => s.calls().length), [1, 1, 1]);
  const args = stubs.assemble.calls()[0];
  assert.strictEqual(value(args, "--session"), sid);
  assert.strictEqual(H.norm(value(args, "--worktree")), H.norm(K.worktree));
  assert.strictEqual(H.norm(value(args, "--output")), H.norm(K.plan(sid, "test-review")));
});
test("a clean review returns COMPLETE with the fingerprint of the gate's worktree", () => {
  const sid = started();
  K.assertResult(exit(sid, 0), 0);
  assert.strictEqual(H.norm(stubs.fingerprint.calls()[0][0]), H.norm(K.worktree));
});
test("an unchanged scope skips the review; a gate gap still warns", () => {
  for (const [rows, warnings] of [[[], 0], [HIGH, 2]]) {
    const sid = fresh({ rows, scope: "unchanged" });
    K.assertResult(at(sid, "start"), warnings);
  }
});
test("a resumed fallback report replaces the review, after the gate only", () => {
  const sid = fresh({ rows: HIGH });
  const report = path.join(W.plansDir, `${sid}-fallback report.md`);
  fs.writeFileSync(report, "fixture report\n");
  const r = at(sid, "start", { file: report });
  K.assertReview(r, sid, FALLBACK, [report]);
  tellsExit(r);
  assert.deepStrictEqual([stubs.gate, stubs.select, stubs.assemble].map((s) => s.calls().length), [1, 0, 0]);
  K.assertResult(exit(sid, 0), 2);
});
caseEnd();

caseBegin("review-tests-gate-rows", "skills/review-tests/scripts/review-tests-driver.js");
test("a gate HIGH warns whatever the exit code; ADVISORY and NOTE are shown and never counted", () => {
  const sid = fresh({ rows: [...HIGH, ...QUIET] });
  const r = at(sid, "start");
  K.assertReview(r, sid);
  for (const l of [...HIGH, ...QUIET]) shown(r, l);
  K.assertResult(exit(sid, 0), 2);
  K.assertResult(exit(started({ rows: QUIET }), 0), 0);
});
test("the JUDGE rows are handed over first; only those judged a gap count", () => {
  for (const [gaps, rows, warnings] of [[[], JUDGE, 0], [[1, 3], JUDGE, 2], [[2], [...HIGH, ...JUDGE], 3]]) {
    const sid = fresh({ rows });
    const r = at(sid, "start");
    H.assertAction(r, "judge");
    for (const l of JUDGE) shown(r, l);
    assert.deepStrictEqual(r.cmds, [], r.show);
    tells(r, "judged", "--input ");
    const judged = at(sid, "judged", { input: { gaps } });
    K.assertReview(judged, sid);
    tellsExit(judged);
    K.assertResult(exit(sid, 0), warnings);
  }
});
test("a judgment that names no row, a row twice or nothing is blocked, and cannot be skipped", () => {
  const sid = fresh({ rows: JUDGE });
  at(sid, "start");
  for (const input of [{}, { gaps: [0] }, { gaps: [4] }, { gaps: [1, 1] }, { gaps: ["1; x"] }, { gaps: "1" }]) {
    H.assertHalt(at(sid, "judged", { input }), "blocked");
  }
  H.assertHalt(exit(sid, 0), "blocked");
});
test("an unsupported language is asked by the main conversation, with nothing else to run", () => {
  const sid = fresh();
  const head = ["ACTION=ask_user", "ASK_ID=review-tests.unsupported-language", "QUESTION=Which%20language%3F", "OPTIONS_DISPLAY=a%20%7C%20b", "NEXT_HINT='fixture'", "REASON='unsupported-language'"];
  K.gateSays(sid, { head, rows: ["JUDGE=unsupported-language pointer=skills/_shared/test-design/append-vs-new.md row=bin/a.zig"] });
  const r = at(sid, "start");
  H.assertAsk(r, "review-tests.unsupported-language");
  assert.deepStrictEqual(r.cmds, []);
  shown(r, "bin/a.zig");
  assert.deepStrictEqual(stubs.assemble.calls(), []);
});
test("a gate that is blocked, fails or prints no action halts before the selection", () => {
  const blocked = { head: ["ACTION=blocked", "NEXT_HINT='fixture'", "REASON='staged-listing-error'"] };
  for (const [o, text] of [[blocked, "staged-listing-error"], [{ exit: 1, stderr: "gate boom\n" }, "gate boom"], [{ head: ["NEXT_HINT='x'"] }, ""]]) {
    const sid = fresh();
    K.gateSays(sid, o);
    const r = at(sid, "start");
    H.assertNoGo(r);
    shown(r, text);
    assert.deepStrictEqual([stubs.select.calls(), stubs.assemble.calls()], [[], []]);
  }
});
caseEnd();

caseBegin("review-tests-selection-and-assembly", "skills/review-tests/scripts/review-tests-driver.js");
test("selection exit 3 asks for the files, exit 4 and any other failure halt", () => {
  const sid = fresh();
  K.gateSays(sid, { wt: "", head: ["ACTION=done", "NEXT_HINT='x'", "REASON='worktree-unresolvable'"] });
  stubs.select.set({ exit: 3 });
  const r = at(sid, "start");
  H.assertAsk(r, "review-tests.manual-files");
  assert.deepStrictEqual(r.cmds, []);
  assert.deepStrictEqual(stubs.assemble.calls(), []);
  for (const code of [4, 2, 1]) {
    const other = fresh();
    stubs.select.set({ exit: code, stderr: "resolver boom\n" });
    const halted = at(other, "start");
    H.assertNoGo(halted);
    shown(halted, "resolver boom");
    assert.deepStrictEqual(stubs.assemble.calls(), []);
  }
});
test("every failed assembly halts with its stderr, though it printed a scope", () => {
  for (const code of [1, 2, 11, 20, 21, 22, 23]) {
    const sid = fresh();
    K.assembleSays("unchanged", { exit: code, stderr: `unstaged or untracked test: tests/x${code}.js\n` });
    const r = at(sid, "start");
    H.assertNoGo(r);
    shown(r, `tests/x${code}.js`);
    H.assertHalt(at(sid, "report"), "blocked");
  }
});
test("an assembly that prints no known scope halts", () => {
  for (const stdout of ["", "SCOPE=bogus\n"]) {
    const sid = fresh();
    K.assembleSays("", { stdout });
    H.assertNoGo(at(sid, "start"));
  }
});
caseEnd();

caseBegin("review-tests-long-calls", "skills/review-tests/scripts/review-tests-driver");
test("the gate and the assembly get 600 seconds each, not the timeout of a short CLI", () => {
  const { start } = require(path.join(H.ROOT, "skills/review-tests/scripts/review-tests-driver/start"));
  const timeouts = {};
  start({
    sid: "sid-long", input: undefined, plansDir: H.fwd(W.plansDir), save() {}, answer: () => "answered", then: () => [],
    cli(rel, _args, o = {}) {
      timeouts[rel] = o.timeout;
      return { code: 0, out: "ACTION=done\nWORKTREE=C:/x/wt\nSCOPE=full\n", err: "" };
    },
  });
  assert.strictEqual(timeouts["skills/review-tests/scripts/gate.js"], 600000);
  assert.strictEqual(timeouts["bin/assemble-test-review-input.js"], 600000);
});
caseEnd();

caseBegin("driver-frame-run-rules", "bin/lib/skill-driver/frame.js");
// Per kind of line, RUN then RUN_CONTINUE: false when the hint does not name it, true when it says what a failure does.
const RULES = [[/\bRUN\b/, /\bRUN lines\b[^.]*; stop at the first one that fails\./],
  [/\bRUN_CONTINUE\b/, /\bRUN_CONTINUE line\b[^.]*\bbut go on to the next line even when it fails\./]];
const rulesOf = (r) => RULES.map(([named, rule]) => named.test(r.kv.NEXT_HINT) && (rule.test(r.kv.NEXT_HINT) || "wrong rule"));
test("NEXT_HINT: a failed RUN stops, a failed RUN_CONTINUE goes on; in an answer and a question, and only when there are any", () => {
  const file = path.join(W.tmp, "rules-driver.js");
  fs.writeFileSync(file, `"use strict";
const F = require(${JSON.stringify(path.join(H.ROOT, "bin/lib/skill-driver/frame"))});
const BODY = { run: [F.run("x")], cont: [F.cont("x")], both: [F.run("x"), F.cont("y")], step: [F.step("x")], none: [] };
const results = Object.keys(BODY);
F.runDriver({ name: "rules", file: "x.js", points: {
  answer: { results, run: (c) => c.answer("run", BODY[c.result]) },
  ask: { results, run: (c) => c.ask("x.y", { question: "q", options: ["a"] }, BODY[c.result]) },
} }, process.argv.slice(2));
`);
  const want = { run: [true, false], cont: [true, true], both: [true, true], step: [false, false], none: [false, false] };
  for (const point of ["answer", "ask"]) {
    for (const [body, rules] of Object.entries(want)) {
      const r = W.spawn(process.execPath, [file, "--at", point, "--session", "sid-rules", "--result", body]);
      assert.strictEqual(r.code, 0, r.show);
      assert.deepStrictEqual(rulesOf(r), rules, `${point} ${body}\n${r.show}`);
    }
  }
});
test("a real driver prints the rule with its RUN line, and none with a judgment", () => {
  assert.deepStrictEqual(rulesOf(at(fresh(), "start")), [true, false]);
  assert.deepStrictEqual(rulesOf(at(fresh({ rows: JUDGE }), "start")), [false, false]);
});
caseEnd();

caseBegin("review-tests-unreviewed-rerun", "skills/review-tests/scripts/review-tests-driver.js");
const note = (...paths) => `REVIEW_LOOP_NOTE: unreviewed=${paths.length} (recorded as Dropped; the next run sends them again): ${paths.join(", ")}\n`;
const rounds = (sid, n) => {
  for (const f of ["last-round", "round-number"]) fs.writeFileSync(path.join(W.controlDir(sid), `test-review-${f}.txt`), `${n}\n`);
};
const draft = (sid) => fs.writeFileSync(K.plan(sid, "test-review"), "- tests/a.js (3 lines, 40 bytes, added)\n- tests/.env (withheld: a denied name or outside the repository; do not read or judge it)\n");
test("a file left unreviewed is assembled and reviewed again while a round is left, then reported", () => {
  const sid = started();
  draft(sid);
  rounds(sid, 1);
  stubs.assemble.set({ match: "", stdout: "SCOPE=delta\nREASON=dropped-left\n" });
  const again = exit(sid, 0, note("tests/a.js"));
  K.assertReview(again, sid);
  tellsExit(again);
  assert.strictEqual(stubs.assemble.calls().length, 1);
  rounds(sid, 2);
  const last = exit(sid, 0, note("tests/a.js"));
  K.assertResult(last, 0);
  shown(last, "tests/a.js");
  assert.strictEqual(stubs.assemble.calls().length, 1);
});
test("a file no run can send is reported and not reviewed again", () => {
  const sid = started();
  draft(sid);
  rounds(sid, 1);
  const r = exit(sid, 0, note("tests/.env"));
  K.assertResult(r, 0);
  shown(r, "tests/.env");
});
test("the review after a resumed report is a codex review, not the report again", () => {
  const sid = fresh();
  const report = path.join(W.plansDir, `${sid}-report.md`);
  fs.writeFileSync(report, "fixture\n");
  at(sid, "start", { file: report });
  draft(sid);
  rounds(sid, 1);
  K.assertReview(exit(sid, 0, note("tests/a.js")), sid);
});
caseEnd();

caseBegin("review-tests-driver-common", "skills/review-tests/scripts/review-tests-driver.js");
test("a fingerprint that fails or is no fingerprint returns no sentinel", () => {
  for (const o of [{ exit: 1, stdout: "", stderr: "fingerprint boom\n" }, { stdout: "" }, { stdout: "x\" ; id\n" }]) {
    const sid = started();
    K.fingerprintSays(o);
    const r = exit(sid, 0);
    H.assertNoGo(r);
    if (o.stderr) shown(r, "fingerprint boom");
  }
});
test("argument errors exit 2; a missing or broken state or input is blocked", () => {
  H.assertUsage(K.run, ["--at", "start", "--session", "s"], [["--at", "start"], ["--at", "exit", "--session", "s"],
    ["--at", "exit", "--session", "s", "--result", "one"], ["--at", "brief", "--session", "s"], ["--at", "high-answer", "--session", "s", "--result", "ok"]]);
  const begin = (sid) => { K.gateSays(sid); K.assembleSays("full"); H.assertAction(at(sid, "start"), "run"); };
  fresh();
  K.blockedStates("review_tests", begin, "exit", { result: 0, input: "ok\n" });
  const sid = fresh();
  H.assertHalt(at(sid, "start", { file: path.join(W.tmp, "absent.md") }), "blocked");
  H.assertHalt(at(started(), "exit", { result: 0 }), "blocked");
});
test("no result without a review: a report after the start, or after a new start, is blocked", () => {
  const sid = started();
  H.assertHalt(at(sid, "report"), "blocked");
  H.assertHalt(K.triage(sid, { remaining: ["C1"] }), "blocked");
  K.assertResult(exit(sid, 0), 0);
  stubs.handoff.set({ match: "" });
  H.assertAction(at(sid, "start"), "run");
  H.assertHalt(at(sid, "report"), "blocked");
});
caseEnd();

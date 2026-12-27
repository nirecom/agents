#!/usr/bin/env node
"use strict";
// Tests: bin/lib/codex-review-loop-actions.js, bin/codex-review-loop-next-action, bin/print-codex-review-loop-actions, skills/_shared/codex-review-loop.md, skills/_shared/codex-review-loop/exit-codes.md
// Tags: TL2, codex-review-loop, directive-output, doc-sync, feature-3275, scope:issue-specific, pwsh-not-required
// #3275 commit 3: the codex review loop's exit -> action table becomes data, a CLI and a generated doc table.
// The fixture (feature-3275-codex-review-loop-actions/*.md) is the expected Markdown, reworded by #3337.
// Assumed API - print-codex-review-loop-actions: --markdown-table prints the Quick reference table
// (header, separator, 9 rows + #2929's rows 11 and 12), --escalation-table the "Escalation by format" table; else exit 2.
// codex-review-loop-actions.js exports rawFileName(format, sessionId, round) -> RAW_FILE basename.
// next-action CLI: see the header of the "next-action" cases below.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..");
const FIX = path.join(__dirname, "feature-3275-codex-review-loop-actions");
const ACTIONS = path.join(ROOT, "bin", "lib", "codex-review-loop-actions.js");
const NEXT = path.join(ROOT, "bin", "codex-review-loop-next-action");
const PRINT = path.join(ROOT, "bin", "print-codex-review-loop-actions");
const LOOP_MD = path.join(ROOT, "skills", "_shared", "codex-review-loop.md");
const EXIT_MD = path.join(ROOT, "skills", "_shared", "codex-review-loop", "exit-codes.md");
const { acceptSentinelHint } = require(path.join(ROOT, "hooks", "workflow-state", "reentry", "accept-gate.js"));

const STAGES = {
  "make-outline-plan": "outline-plan",
  "make-detail-plan": "detail-plan",
  "review-tests": "test-review",
  "review-plan-security": "security-plan",
  "review-code-security": "security-code",
};
const CONTRACT_B = [0, 1, 2, 3, 4, 6, 7, 8, 9];
const HALT = /^ACTION=(blocked|abort)$/m;

const restore = isolate();
const NEUTRAL = fs.mkdtempSync(path.join(os.tmpdir(), "c3275-"));
fs.mkdirSync(path.join(NEUTRAL, "transcripts-empty"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(NEUTRAL, "transcripts-empty");
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => {
  restore();
  fs.rmSync(NEUTRAL, { recursive: true, force: true });
});

const lines = (text) => text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
const fixture = (name) => lines(fs.readFileSync(path.join(FIX, name), "utf8"));

// docTable(file, header) -> the table lines from the header row to the first non-table line.
function docTable(file, header) {
  const all = lines(fs.readFileSync(file, "utf8"));
  const at = all.indexOf(header);
  assert.ok(at >= 0, `${path.basename(file)} has no table header ${header}`);
  const end = all.findIndex((l, i) => i > at && !l.startsWith("|"));
  return all.slice(at, end < 0 ? all.length : end);
}

function run(file, args) {
  assert.ok(fs.existsSync(file), `${path.relative(ROOT, file)} does not exist yet`);
  const r = spawnSync(process.execPath, [file, ...args], { cwd: NEUTRAL, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: (r.stdout || "").replace(/\r\n/g, "\n"), err: r.stderr || "" };
}
const printTable = (flag) => run(PRINT, [flag]);

let ctlSeq = 0;
// controlDir(files) -> a fresh control dir holding the given post-round control files.
function controlDir(files) {
  const dir = path.join(NEUTRAL, `ctl-${++ctlSeq}`);
  fs.mkdirSync(dir);
  for (const [name, body] of Object.entries(files || {})) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}
const next = (stage, exit, dir) =>
  run(NEXT, ["--format", STAGES[stage], "--stage", stage, "--exit", String(exit), "--control-dir", dir || controlDir()]);

// #2929 adds Quick reference rows 11 (BASELINE_FAILED) and 12 (OVER_LIMIT); their wording is the
// implementation's, so the pre-#3275 rows are compared with those two rows taken out.
const NEW_2929_EXITS = ["11", "12"];
const exitCell = (row) => (row.match(/^\| *(\d+) *\|/) || [])[1];
const withoutNewRows = (rows) => rows.filter((r) => !NEW_2929_EXITS.includes(exitCell(r)));
const assertNewRows = (rows, label) => {
  for (const e of NEW_2929_EXITS) assert.ok(rows.some((r) => exitCell(r) === e), `${label} lacks the exit ${e} row`);
};

caseBegin("fixture-matches-pre-change-doc", "skills/_shared/codex-review-loop.md");
test("the fixture is the Quick reference table of codex-review-loop.md (plus the #2929 rows 11 and 12)", () => {
  const doc = docTable(LOOP_MD, "| Exit | Name | Orchestrator action |");
  assert.deepStrictEqual(withoutNewRows(doc), fixture("quick-reference.md"));
  assertNewRows(doc, "codex-review-loop.md");
});
test("the fixture is the Escalation by format table of exit-codes.md", () => {
  const head = fixture("escalation-by-format.md")[0];
  assert.deepStrictEqual(docTable(EXIT_MD, head), fixture("escalation-by-format.md"));
});
caseEnd();

caseBegin("data-rows-match-fixture", "bin/print-codex-review-loop-actions");
test("--markdown-table renders the Quick reference rows 1:1, plus the #2929 rows 11 and 12", () => {
  const r = printTable("--markdown-table");
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(withoutNewRows(lines(r.out)), fixture("quick-reference.md"));
  assertNewRows(lines(r.out), "--markdown-table");
});
test("--escalation-table renders the Escalation by format rows 1:1", () => {
  const r = printTable("--escalation-table");
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(lines(r.out), fixture("escalation-by-format.md"));
});
test("an unknown flag and no flag are usage errors (exit 2)", () => {
  assert.strictEqual(printTable("--no-such-flag").rc, 2);
  assert.strictEqual(run(PRINT, []).rc, 2);
});
caseEnd();

caseBegin("doc-sync-generated-tables", "skills/_shared/codex-review-loop.md");
test("codex-review-loop.md carries the generator's Quick reference table byte for byte", () => {
  const gen = lines(printTable("--markdown-table").out);
  assert.deepStrictEqual(docTable(LOOP_MD, gen[0]), gen);
});
test("exit-codes.md carries the generator's Escalation by format table byte for byte", () => {
  const gen = lines(printTable("--escalation-table").out);
  assert.deepStrictEqual(docTable(EXIT_MD, gen[0]), gen);
});
caseEnd();

caseBegin("raw-prefix-column", "bin/lib/codex-review-loop-actions.js");
test("rawFileName names the d.1 RAW_FILE of every format", () => {
  assert.ok(fs.existsSync(ACTIONS), "bin/lib/codex-review-loop-actions.js does not exist yet");
  const { rawFileName } = require(ACTIONS);
  assert.strictEqual(rawFileName("detail-plan", "S", 3), "S-codex-round-3-raw.md");
  assert.strictEqual(rawFileName("outline-plan", "S", 3), "S-outline-codex-round-3-raw.md");
  assert.strictEqual(rawFileName("security-plan", "S", 3), "S-security-plan-codex-round-3-raw.md");
  assert.strictEqual(rawFileName("test-review", "S", 3), "S-test-review-codex-round-3-raw.md");
  assert.strictEqual(rawFileName("security-code", "S", 3), "S-security-code-codex-round-3-raw.md");
  assert.throws(() => rawFileName("no-such-format", "S", 3));
});
caseEnd();

// next-action CLI: --format --stage --exit --control-dir; stdout is the directive block
// (ACTION= / NEXT_SKILL= / NEXT_HINT='..' / REASON='..' [/ RUN=..]), rc 0 for a known row,
// rc 2 and no ACTION= line for an unknown (stage, exit). HALT rows print ACTION=blocked|abort.
// Control files read: <format>-escalation-summary.txt (its text is shown on exit 2/6) and
// <format>-finalize-check.txt (line 1 ok|failed, then the check's stderr; failed -> HALT).
caseBegin("next-action-every-row", "bin/codex-review-loop-next-action");
test("every stage answers every Contract B exit with a directive block", () => {
  for (const stage of Object.keys(STAGES)) {
    for (const exit of CONTRACT_B) {
      const r = next(stage, exit);
      assert.strictEqual(r.rc, 0, `${stage} exit ${exit}: rc ${r.rc} ${r.err}`);
      for (const key of [/^ACTION=\S+$/m, /^NEXT_SKILL=/m, /^NEXT_HINT='.*'$/m, /^REASON='.*'$/m]) {
        assert.match(r.out, key, `${stage} exit ${exit}`);
      }
    }
  }
});
test("exits 4, 7, 8 and 9 are HALT on every stage", () => {
  for (const stage of Object.keys(STAGES)) {
    for (const exit of [4, 7, 8, 9]) assert.match(next(stage, exit).out, HALT, `${stage} exit ${exit}`);
  }
});
caseEnd();

// Exits 0-3 per stage, pinned to codex-review-loop.md (Quick reference, "Exit 3 = ", the
// round-continuing paragraph) and exit-codes.md "Escalation by format":
//   0 -> not HALT, no ask; review-tests alone gets a RUN= line firing WORKFLOW_REVIEW_TESTS_COMPLETE.
//   1 -> not HALT, no ask, no workflow sentinel; review-only stages re-invoke their own skill
//        (ACTION=invoke, NEXT_SKILL=<stage>), planner stages re-delegate to PLANNER_AGENT.
//   2 -> the loop stops (never invoke/done), no accept CLI; outline-plan confirms direction with
//        AskUserQuestion (codex-review-loop.escalate) then /clarify-intent, no other stage does.
//   3 -> not HALT; launches REVIEWER_AGENT with the reviewer model (resolver command or its value)
//        and gives the stage wrapper's --fallback-brief run as a RUN= line.
const REVIEW_ONLY = ["review-tests", "review-plan-security", "review-code-security"];
const PLANNER = { "make-outline-plan": "outline-planner", "make-detail-plan": "detail-planner" };
const REVIEWER = {
  "make-outline-plan": "outline-reviewer",
  "make-detail-plan": "detail-reviewer",
  "review-tests": "test-reviewer",
  "review-plan-security": "plan-security-reviewer",
  "review-code-security": "security-scanner",
};
const field = (out, key) => (out.match(new RegExp(`^${key}=(.*)$`, "m")) || [])[1];
const runLines = (out) => out.split("\n").filter((l) => l.startsWith("RUN="));
const reviewerModel = () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "bin", "resolve-role-model"), "--role", "reviewer"], {
    cwd: NEUTRAL, encoding: "utf8", timeout: 30000,
  });
  return ((r.stdout || "").match(/^model=(\S+)/m) || [])[1];
};

caseBegin("next-action-exit0-3-per-format", "bin/codex-review-loop-next-action");
test("exit 0: no HALT, no ask; only review-tests fires WORKFLOW_REVIEW_TESTS_COMPLETE", () => {
  for (const stage of Object.keys(STAGES)) {
    const out = next(stage, 0).out;
    assert.doesNotMatch(out, /^ACTION=(blocked|abort|ask_user)$/m, `${stage}: ${out}`);
    const fires = runLines(out).some((l) => l.includes("<<WORKFLOW_REVIEW_TESTS_COMPLETE"));
    assert.strictEqual(fires, stage === "review-tests", `${stage}: ${out}`);
  }
});
test("exit 1: the loop continues - review-only stages re-invoke their skill, planner stages re-delegate", () => {
  for (const stage of Object.keys(STAGES)) {
    const out = next(stage, 1).out;
    assert.doesNotMatch(out, /^ACTION=(blocked|abort|ask_user|done)$/m, `${stage}: ${out}`);
    assert.ok(!out.includes("<<WORKFLOW_"), `${stage} exit 1 must fire no workflow sentinel: ${out}`);
    if (REVIEW_ONLY.includes(stage)) {
      assert.strictEqual(field(out, "ACTION"), "invoke", `${stage}: ${out}`);
      assert.strictEqual(field(out, "NEXT_SKILL"), stage, `${stage}: ${out}`);
    } else {
      assert.ok(field(out, "NEXT_HINT").includes(PLANNER[stage]), `${stage} NEXT_HINT names ${PLANNER[stage]}: ${out}`);
      assert.match(field(out, "NEXT_HINT"), /PLANNER_MODEL|model/, `${stage}: ${out}`);
    }
  }
});
test("exit 2: the loop stops with no accept CLI; only outline-plan asks and returns to /clarify-intent", () => {
  for (const stage of Object.keys(STAGES)) {
    const out = next(stage, 2).out;
    assert.doesNotMatch(out, /^ACTION=(invoke|done)$/m, `${stage}: ${out}`);
    assert.ok(!out.includes("accept-exit6-residual"), `${stage} exit 2 has no accept CLI: ${out}`);
    const outline = stage === "make-outline-plan";
    assert.strictEqual(out.includes("codex-review-loop.escalate"), outline, `${stage}: ${out}`);
    assert.strictEqual(out.includes("/clarify-intent"), outline, `${stage}: ${out}`);
  }
});
test("exit 3: REVIEWER_AGENT launch with the reviewer model, the --fallback-brief run as a RUN= line", () => {
  const model = reviewerModel();
  for (const stage of Object.keys(STAGES)) {
    const out = next(stage, 3).out;
    assert.doesNotMatch(out, /^ACTION=(blocked|abort|done)$/m, `${stage}: ${out}`);
    assert.ok(out.includes(REVIEWER[stage]), `${stage} exit 3 names ${REVIEWER[stage]}: ${out}`);
    const viaResolver = out.includes("resolve-role-model") && /--role reviewer([^-a-z]|$)/m.test(out);
    const viaValue = Boolean(model) && new RegExp(`model[=:] ?\`?${model}([^-a-z0-9]|$)`, "m").test(out);
    assert.ok(viaResolver || viaValue, `${stage} exit 3 passes the reviewer model: ${out}`);
    const brief = runLines(out).filter((l) => l.includes(`skills/${stage}/scripts/`));
    assert.ok(brief.some((l) => /--fallback-brief|run-fallback-review\.sh/.test(l)), `${stage} RUN= fallback: ${out}`);
  }
});
caseEnd();

caseBegin("next-action-exit10-review-tests-only", "bin/codex-review-loop-next-action");
test("exit 10 is a HALT row of stage review-tests only", () => {
  assert.match(next("review-tests", 10).out, HALT);
  for (const stage of Object.keys(STAGES).filter((s) => s !== "review-tests")) {
    const r = next(stage, 10);
    assert.strictEqual(r.rc, 2, `${stage} exit 10 must be an unknown row`);
    assert.doesNotMatch(r.out, /^ACTION=/m);
  }
});
caseEnd();

// #2929 Step 5 / 8: exit 11 (BASELINE_FAILED) is HALT on every stage, never falls back, and separates
// "record unreadable -> downstream reset" from "write failed -> remove the cause, rerun"; exit 12
// (OVER_LIMIT) is a known row on every stage that does not fall back either.
caseBegin("next-action-exit11-12-every-stage", "bin/lib/codex-review-loop-actions.js");
test("exit 11: HALT without fallback, naming both the reset recovery and the rerun recovery", () => {
  for (const stage of Object.keys(STAGES)) {
    const r = next(stage, 11);
    assert.strictEqual(r.rc, 0, `${stage} exit 11: rc ${r.rc} ${r.err}`);
    assert.match(r.out, HALT, `${stage}: ${r.out}`);
    assert.ok(!runLines(r.out).some((l) => /--fallback-brief|run-fallback-review\.sh/.test(l)), `${stage}: ${r.out}`);
    assert.match(r.out, /reset/i, `${stage} exit 11 names the downstream reset: ${r.out}`);
    assert.match(r.out, /re-?run/i, `${stage} exit 11 names the rerun: ${r.out}`);
  }
});
test("exit 12: HALT with nothing to run, offering the accept sentinel of the stage's own step", () => {
  const ACCEPT = {
    "review-tests": ["review-tests-warnings", "review_tests"],
    "review-code-security": ["review-residual", "review_security"],
    "review-plan-security": ["review-residual", "detail"],
    "make-outline-plan": ["review-residual", "outline"],
    "make-detail-plan": ["review-residual", "detail"],
  };
  for (const stage of Object.keys(STAGES)) {
    const r = next(stage, 12);
    assert.strictEqual(r.rc, 0, `${stage} exit 12: rc ${r.rc} ${r.err}`);
    assert.match(r.out, HALT, `${stage}: ${r.out}`);
    assert.deepStrictEqual(runLines(r.out), [], `${stage}: ${r.out}`);
    assert.ok(ACCEPT[stage], `${stage}: no expected accept sentinel in this table`);
    assert.ok(r.out.includes(acceptSentinelHint(...ACCEPT[stage])), `${stage}: ${r.out}`);
  }
});
caseEnd();

caseBegin("next-action-exit6-accept-line", "bin/codex-review-loop-next-action");
test("review-tests exit 6 prints the acceptSentinelHint text verbatim", () => {
  const r = next("review-tests", 6);
  assert.ok(r.out.includes(acceptSentinelHint("review-tests-warnings", "review_tests")), r.out);
});
test("every other stage's exit 6 names accept-exit6-residual with its own format", () => {
  for (const stage of Object.keys(STAGES).filter((s) => s !== "review-tests")) {
    const r = next(stage, 6);
    assert.ok(r.out.includes('bin/accept-exit6-residual" --session'), `${stage}: ${r.out}`);
    assert.ok(r.out.includes(`--format ${STAGES[stage]}`), `${stage}: ${r.out}`);
  }
});
caseEnd();

caseBegin("next-action-control-files", "bin/codex-review-loop-next-action");
test("the escalation summary written by post-round is shown on exit 2 and 6", () => {
  for (const [stage, exit] of [["make-detail-plan", 2], ["review-plan-security", 6]]) {
    const dir = controlDir({ [`${STAGES[stage]}-escalation-summary.txt`]: "SUMMARY-MARKER-3275 C1 HIGH\n" });
    assert.ok(next(stage, exit, dir).out.includes("SUMMARY-MARKER-3275"), `${stage} exit ${exit}`);
  }
});
test("a failed finalize check turns exit 2 and 6 into HALT with the check's stderr", () => {
  for (const [stage, exit] of [["make-outline-plan", 2], ["review-tests", 6]]) {
    const failed = controlDir({ [`${STAGES[stage]}-finalize-check.txt`]: "failed\nFINALIZE-STDERR-3275\n" });
    const r = next(stage, exit, failed);
    assert.match(r.out, HALT, `${stage} exit ${exit}: ${r.out}`);
    assert.ok(r.out.includes("FINALIZE-STDERR-3275"), r.out);
    const ok = controlDir({ [`${STAGES[stage]}-finalize-check.txt`]: "ok\n" });
    assert.notStrictEqual(next(stage, exit, ok).out, r.out, "ok and failed must differ");
  }
});
caseEnd();

// Round cap used up: post-round writes `round-cap` as line 1 of <format>-finalize-check.txt (exit 2 only).
caseBegin("next-action-round-cap", "bin/lib/codex-review-loop-actions.js");
const checkDir = (stage, body) => controlDir({ [`${STAGES[stage]}-finalize-check.txt`]: body });
for (const stage of Object.keys(STAGES)) {
  test(`exit 2 with round-cap: ${stage} stops with the dedicated hint`, () => {
    const r = next(stage, 2, checkDir(stage, "round-cap\n"));
    assert.strictEqual(r.rc, 0, r.err);
    assert.strictEqual(field(r.out, "ACTION"), "stop", r.out);
    assert.deepStrictEqual(runLines(r.out), [], r.out);
    const hint = field(r.out, "NEXT_HINT");
    assert.match(hint, /round cap/i);
    assert.match(hint, /no reviewer|nothing (was|is) recorded/i);
    assert.match(hint, /(do not|never)[^.]*re-?run/i);
    assert.match(hint, /(do not|never)[^.]*WORKFLOW_RESET_FROM/i);
    assert.ok(!r.out.includes("not finalized"), r.out);
    assert.ok(!r.out.includes("accept-exit6-residual"), r.out);
    const accept = acceptSentinelHint("review-tests-warnings", "review_tests");
    assert.strictEqual(r.out.includes(accept), stage === "review-tests", r.out);
    assert.strictEqual(r.out.includes("WARNINGS_ACCEPTED"), stage === "review-tests", r.out);
    if (stage !== "make-outline-plan") {
      assert.ok(!r.out.includes("codex-review-loop.escalate"), r.out);
      assert.ok(!r.out.includes("/clarify-intent"), r.out);
    }
  });
}
test("round-cap leaves the other finalize-check values and exit 6 alone", () => {
  for (const stage of Object.keys(STAGES)) {
    const failed = next(stage, 2, checkDir(stage, "failed\nFINALIZE-STDERR-3275\n")).out;
    assert.match(failed, HALT, `${stage}: ${failed}`);
    assert.ok(failed.includes("not finalized"), `${stage}: ${failed}`);
    assert.ok(!failed.includes("accept-exit6-residual"), `${stage}: ${failed}`);
    assert.doesNotMatch(next(stage, 2, checkDir(stage, "ok\n")).out, /round cap/i, stage);
    assert.doesNotMatch(next(stage, 6, checkDir(stage, "round-cap\n")).out, /round cap/i, stage);
  }
});
for (const stage of ["review-plan-security", "review-code-security"]) {
  test(`round-cap: ${stage} points at the SUMMARY lines, else at its RAW_FILE, and prints a kept summary`, () => {
    const format = STAGES[stage];
    const r = next(stage, 2, controlDir({
      [`${format}-finalize-check.txt`]: "round-cap\n",
      [`${format}-escalation-summary.txt`]: "CAP-SUMMARY-3275 C1\nCAP-SUMMARY-3275 C2\n",
    }));
    const hint = field(r.out, "NEXT_HINT");
    assert.match(hint, /round cap/i);
    assert.match(hint, /SUMMARY lines.*RAW_FILE/);
    assert.ok(hint.includes(`<session-id>-${format}-codex-round-<N>-raw.md`), hint);
    assert.match(r.out, /^SUMMARY: CAP-SUMMARY-3275 C1\nSUMMARY: CAP-SUMMARY-3275 C2$/m);
    assert.doesNotMatch(next(stage, 2, checkDir(stage, "round-cap\n")).out, /^SUMMARY: /m);
  });
}
test("round-cap: review-tests returns neither sentinel and no RUN-IN-MAIN line", () => {
  const hint = field(next("review-tests", 2, checkDir("review-tests", "round-cap\n")).out, "NEXT_HINT");
  assert.match(hint, /neither sentinel/i);
  assert.match(hint, /no RUN-IN-MAIN line/i);
});
caseEnd();

caseBegin("next-action-exit3-brief-failure", "bin/lib/codex-review-loop-actions.js");
for (const stage of Object.keys(STAGES)) {
  test(`exit 3: ${stage} covers a non-zero exit of the brief step`, () => {
    const hint = field(next(stage, 3).out, "NEXT_HINT");
    const near = /(brief|RUN line|step 1)[^\n]{0,160}non-?zero(?!-size)|non-?zero(?!-size)[^\n]{0,160}(brief|RUN line|step 1)/i;
    assert.match(hint, near);
  });
  test(`exit 3: ${stage} treats exit 1 of the brief run as a refusal, not a round`, () => {
    const refusal = (field(next(stage, 3).out, "NEXT_HINT").match(/exit 1 of the brief run[^;]*/) || [""])[0];
    for (const want of [/refusal/i, /HALT/, /no reviewer/i, /no sentinel/i]) assert.match(refusal, want);
  });
}
caseEnd();

caseBegin("skill-md-pointer", "bin/codex-review-loop-next-action");
test("the five SKILL.md exit branches point at codex-review-loop-next-action", () => {
  for (const stage of Object.keys(STAGES)) {
    const md = fs.readFileSync(path.join(ROOT, "skills", stage, "SKILL.md"), "utf8");
    assert.ok(md.includes("codex-review-loop-next-action"), `skills/${stage}/SKILL.md`);
  }
});
caseEnd();

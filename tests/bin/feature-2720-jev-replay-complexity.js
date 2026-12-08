"use strict";
// Tests: bin/lib/jev-replay/complexity-mode.js, bin/lib/jev-replay/labels.js, bin/lib/jev-replay/summary.js, bin/lib/jev-replay/cli.js
// Tags: TL2, bin, jev, jev-replay, replay, complexity, complexity-judge, labels, retry, short-circuit, mock-server, stub, scope:issue-specific, pwsh-not-required
// #2720 D4 / T1: `bin/jev-replay complexity` replays S2-architecture of complexity-judge against
// the mock Jev and a stub `claude` (fixture: tests/bin/feature-2985-jev-replay/fixture.js, plus a
// sequence stub here so one call's answer can differ from the next). The assumed interface of
// each group sits above its caseBegin.
// TL3 gap (what this test does NOT catch):
// - the real Jev and the real `claude -p` answering the real rubric (D3 measurement, T4 optional)
// - Jev's own run-to-run variance (the mock answers a fixed p per key)
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const fx = require("./feature-2985-jev-replay/fixture");
after(() => { fx.cleanup(); restore(); });

const SID = "21111111-2222-4333-8444-555555555555";
const UNREACHABLE = { JEV_BASE_URL: "http://127.0.0.1:1" };
const LIB = path.join(fx.REPO, "bin", "lib", "jev-replay");
const fwd = (p) => p.replace(/\\/g, "/");
const put = (sc, name, text) => { const f = path.join(sc.dir, name); fs.writeFileSync(f, text); return f; };
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-9;
const inputText = (marker) => `stage: complexity\nintent: full\nissue body: full\nsources:\nintent.md\nsources_unavailable: -\n\n## intent\n${marker}\n`;
const LOW = { s2_architecture: 0.2, s3_security: 0.2, s5_breaking: 0.2 };

// A `claude` stub answering answers[i] on its i-th call (the last one repeats); a null answer,
// or answers null, exits 1. Re-arming restarts the count. Logs argv and stdin to
// CLAUDE_STUB_LOG like the fixture's stub.
function seqClaude(sc, answers) {
  const js = path.join(sc.dir, "seq-claude.js");
  const seq = put(sc, "seq.json", JSON.stringify(answers));
  const counter = path.join(sc.dir, "seq.count");
  fs.rmSync(counter, { force: true });
  fs.writeFileSync(js, [
    "const fs = require('fs');",
    "let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch (_e) { stdin = ''; }",
    "fs.appendFileSync(process.env.CLAUDE_STUB_LOG, JSON.stringify({ argv: process.argv.slice(2), stdin }) + '\\n');",
    `const answers = JSON.parse(fs.readFileSync(${JSON.stringify(fwd(seq))}, 'utf8'));`,
    "if (answers === null) process.exit(1);",
    `const cf = ${JSON.stringify(fwd(counter))};`,
    "const i = fs.existsSync(cf) ? Number(fs.readFileSync(cf, 'utf8')) : 0;",
    "fs.writeFileSync(cf, String(i + 1));",
    "const a = answers[Math.min(i, answers.length - 1)];",
    "if (a === null) process.exit(1);",
    "process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: a }));",
  ].join("\n"));
  const sh = path.join(sc.dir, "seq-claude");
  fs.writeFileSync(sh, `#!/usr/bin/env bash\nexec node '${fwd(js)}' "$@"\n`, { mode: 0o755 });
  return { CLAUDE_BIN: fwd(sh) };
}

// One labelled input, recorded under both points that may carry a stage-complexity input; the
// same text is one input (deduplicated by sha256), whichever point the mode reads.
function addLabelled(sc, tid, text, recordedSha) {
  for (const point of ["complexity-judge", "detail-skip"]) fx.addInput(sc, { point, stage: "complexity", sid: SID, tid, text, recordedSha });
}
const args = (sc, labels, runs, more = []) => ["complexity", "--rubric-root", fx.REPO, "--stage", "complexity", "--labels", labels, "--out", sc.out, "--runs", String(runs), ...more];
const shaOf = (t) => fx.sha(Buffer.from(t, "utf8"));
const byRun = (rows) => rows.slice().sort((a, b) => a.run - b.run);

// Assumed: labels.js exports COMPLEXITY_LABELS = ["s2-needed", "s2-not-needed", "undecidable"]
// and parseLabels(text, allowed = LABELS); without `allowed` nothing changes.
caseBegin("jev-replay-complexity-labels", "bin/lib/jev-replay/labels.js");
test("parseLabels with COMPLEXITY_LABELS: s2 labels accepted, rubric labels refused", () => {
  const { COMPLEXITY_LABELS, parseLabels } = require(path.join(LIB, "labels.js"));
  assert.deepStrictEqual(COMPLEXITY_LABELS, ["s2-needed", "s2-not-needed", "undecidable"]);
  const rows = parseLabels(`a | ${SID} | complexity | s2-needed | r\nb | ${SID} | complexity | s2-not-needed | r\nc | ${SID} | complexity | undecidable | r\n`, COMPLEXITY_LABELS);
  assert.deepStrictEqual(rows.map((r) => r.label), ["s2-needed", "s2-not-needed", "undecidable"]);
  assert.throws(() => parseLabels(`a | ${SID} | complexity | skip-right | r\n`, COMPLEXITY_LABELS), /unknown label/);
});
test("regression: parseLabels without allowed keeps the rubric labels only", () => {
  const { LABELS, parseLabels } = require(path.join(LIB, "labels.js"));
  assert.deepStrictEqual(LABELS, ["skip-right", "skip-wrong", "undecidable"]);
  assert.strictEqual(parseLabels(`a | ${SID} | outline | skip-right | r\n`)[0].label, "skip-right");
  assert.throws(() => parseLabels(`a | ${SID} | complexity | s2-needed | r\n`), /unknown label/);
});
caseEnd();

// Assumed: mode `complexity` (positional, like rubric / header) takes the rubric flags, REQUIRED
// set, --runs rule and exit codes 0/1/2/3 of mode rubric.
caseBegin("jev-replay-complexity-parse-args", "bin/lib/jev-replay/cli.js");
test("parseArgs complexity: the rubric flags; missing --labels / --out and an unknown stage are errors", () => {
  const { parseArgs } = require(path.join(LIB, "cli.js"));
  const o = parseArgs(["complexity", "--rubric-root", ".", "--stage", "complexity", "--labels", "l.md", "--out", "o.jsonl"]);
  assert.deepStrictEqual([o.mode, o.stage, o.runs, o.error], ["complexity", "complexity", 3, undefined]);
  assert.strictEqual(o.rubricRoot, path.resolve("."));
  assert.ok(parseArgs(["complexity", "--rubric-root", ".", "--stage", "complexity", "--out", "o"]).error, "no --labels");
  assert.ok(parseArgs(["complexity", "--rubric-root", ".", "--stage", "complexity", "--labels", "l"]).error, "no --out");
  assert.ok(parseArgs(["complexity", "--rubric-root", ".", "--stage", "detail", "--labels", "l", "--out", "o"]).error, "unknown stage");
});
caseEnd();

// Assumed (complexity-mode.js): each run asks Jev again; the <root> complexity-judge entry,
// adapter and applyGate decide; an input without `point:` gets insertHeaderLines(text,
// "complexity-judge") for Jev and the LLM. Row per run: labels_sha256, input_sha256, ticket,
// session, stage, label, run, retry, jev_p_s2, adopted_by (jev | llm | short-circuit-llm), s2,
// s0, unresolved, model. Run kv: labels_sha256, inputs, sha256_mismatch, runs_appended,
// jev_failed, llm_failed.
caseBegin("jev-replay-complexity-jev-adopts", "bin/lib/jev-replay/complexity-mode.js");
test("Jev adopts S2: Jev asked once per run (3), no LLM call, rows carry labels_sha256 and the D4 fields", () => {
  const sc = fx.scenario("cx-adopt");
  const text = inputText("BODY-MARKER-adopt");
  addLabelled(sc, "a000000000000001", text);
  const labels = put(sc, "labels.md", `a000000000000001 | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: { s2_architecture: 0.9, s3_security: 0.2, s5_breaking: 0.2 } });
  const r = fx.replay(sc, args(sc, labels, 3), seqClaude(sc, ["SIGNALS: none"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  const states = fx.jevStates();
  assert.strictEqual(states.length, 3, "p is not reused: one Jev request per run");
  assert.ok(states.every((s) => s.includes("BODY-MARKER-adopt") && s.includes("\npoint: complexity-judge\n")), "header added for Jev");
  const rows = byRun(fx.jsonl(sc.out));
  assert.deepStrictEqual(rows.map((x) => x.run), [1, 2, 3], JSON.stringify(rows));
  for (const x of rows) {
    assert.strictEqual(x.labels_sha256, fx.sha(fs.readFileSync(labels)));
    assert.strictEqual(x.input_sha256, shaOf(text));
    assert.ok(near(x.jev_p_s2, 0.9), `jev_p_s2 ${x.jev_p_s2}`);
    assert.deepStrictEqual([x.adopted_by, x.s2, x.s0, x.unresolved, x.retry], ["jev", true, false, false, 0]);
    assert.ok("model" in x, "row has model");
  }
  assert.strictEqual(fx.claudeCalls(sc).length, 0, "S2 adopted by Jev: claude never asked");
});
caseEnd();

// Assumed: the LLM prompt is <root> agents/complexity-judge.md body + skills/_shared/
// judge-task-complexity.md + the input with its header; --model is that agent's frontmatter
// model (the adapter's frontmatterModel()); the last line is read with <root> parseSubagent.
caseBegin("jev-replay-complexity-llm-fallback", "bin/lib/jev-replay/complexity-mode.js");
test("Jev holds S2: the LLM is asked each run with the complexity-judge prompt and the root's model", () => {
  const sc = fx.scenario("cx-llm");
  addLabelled(sc, "a000000000000002", inputText("BODY-MARKER-llm"));
  const labels = put(sc, "labels.md", `a000000000000002 | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: LOW });
  const r = fx.replay(sc, args(sc, labels, 2), seqClaude(sc, ["thinking\nSIGNALS: S2-architecture"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  const calls = fx.jsonl(sc.claudeLog);
  assert.strictEqual(calls.length, 2, "one claude call per run");
  const { frontmatterModel } = require(path.join(fx.REPO, "bin", "workflow", "lib", "jev-complexity-adapter.js"));
  for (const c of calls) {
    const at = c.argv.indexOf("--model");
    assert.ok(at >= 0 && c.argv[at + 1] === frontmatterModel(), `--model is the root agent's: ${c.argv.join(" ")} vs ${frontmatterModel()}`);
    for (const s of ["### S2-architecture", "## Judgment rules", "point: complexity-judge", "BODY-MARKER-llm", "SIGNALS:"]) assert.ok(c.stdin.includes(s), `prompt carries ${s}`);
  }
  for (const x of fx.jsonl(sc.out)) {
    assert.deepStrictEqual([x.adopted_by, x.s2, x.s0, x.unresolved, x.retry, x.model], ["llm", true, false, false, 0, frontmatterModel()]);
    assert.ok(near(x.jev_p_s2, 0.2));
  }
});
caseEnd();

caseBegin("jev-replay-complexity-short-circuit", "bin/lib/jev-replay/complexity-mode.js");
test("another key short-circuits the gate: S2 left unjudged, so the LLM is still asked (short-circuit-llm)", () => {
  const sc = fx.scenario("cx-sc");
  addLabelled(sc, "a000000000000003", inputText("BODY-MARKER-sc"));
  const labels = put(sc, "labels.md", `a000000000000003 | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: { s2_architecture: 0.2, s3_security: 0.9, s5_breaking: 0.2 } });
  const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, ["SIGNALS: S3-security"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(fx.claudeCalls(sc).length, 1);
  const [x] = fx.jsonl(sc.out);
  assert.deepStrictEqual([x.adopted_by, x.s2, x.s0, x.unresolved], ["short-circuit-llm", false, false, false]);
});
caseEnd();

// Assumed: on an s2-needed input a run answered parse-fallback or S0-undecidable is asked once
// more in the same process (row retry: 1); still undecidable -> unresolved: true. s2-not-needed
// inputs are not retried.
caseBegin("jev-replay-complexity-retry", "bin/lib/jev-replay/complexity-mode.js");
test("s2-needed: a parse failure is retried once and the retry's answer kept", () => {
  const sc = fx.scenario("cx-retry-ok");
  addLabelled(sc, "a000000000000004", inputText("BODY-MARKER-retry-ok"));
  const labels = put(sc, "labels.md", `a000000000000004 | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: LOW });
  const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, ["no contract line here", "SIGNALS: S2-architecture"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(fx.claudeCalls(sc).length, 2, "asked once more");
  const rows = fx.jsonl(sc.out);
  assert.strictEqual(rows.length, 1, "one row per run");
  assert.deepStrictEqual([rows[0].retry, rows[0].s2, rows[0].s0, rows[0].unresolved], [1, true, false, false]);
});
test("s2-needed: S0-undecidable twice -> unresolved, no third call", () => {
  const sc = fx.scenario("cx-retry-ng");
  addLabelled(sc, "a000000000000005", inputText("BODY-MARKER-retry-ng"));
  const labels = put(sc, "labels.md", `a000000000000005 | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: LOW });
  const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, ["SIGNALS: S0-undecidable"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(fx.claudeCalls(sc).length, 2, "one retry only");
  const [x] = fx.jsonl(sc.out);
  assert.deepStrictEqual([x.retry, x.s2, x.s0, x.unresolved], [1, false, true, true]);
});
test("s2-not-needed: S0-undecidable is recorded as S0 and not retried", () => {
  const sc = fx.scenario("cx-retry-not-needed");
  addLabelled(sc, "a000000000000006", inputText("BODY-MARKER-not-needed"));
  const labels = put(sc, "labels.md", `a000000000000006 | ${SID} | complexity | s2-not-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: LOW });
  const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, ["SIGNALS: S0-undecidable"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(fx.claudeCalls(sc).length, 1, "no retry");
  const [x] = fx.jsonl(sc.out);
  assert.deepStrictEqual([x.retry, x.s2, x.s0, x.unresolved], [0, false, true, false]);
});
caseEnd();

// Assumed: inputs come as in rubric-mode selectInputs; a sha256 mismatch is excluded and printed
// as sha256_mismatch=<n>; label undecidable is not run; the decision log is only read.
caseBegin("jev-replay-complexity-input-selection", "bin/lib/jev-replay/complexity-mode.js");
test("sha256 mismatch excluded and counted; undecidable label not run; an existing header not doubled", () => {
  const sc = fx.scenario("cx-select");
  addLabelled(sc, "a000000000000007", inputText("BODY-MARKER-bad"), fx.sha("other"));
  const has = inputText("BODY-MARKER-has").replace("stage: complexity\n", "stage: complexity\npoint: complexity-judge\n");
  addLabelled(sc, "a000000000000008", has);
  addLabelled(sc, "a000000000000009", inputText("BODY-MARKER-undecidable"));
  const labels = put(sc, "labels.md", [
    `a000000000000007 | ${SID} | complexity | s2-needed | r`, `a000000000000008 | ${SID} | complexity | s2-not-needed | r`,
    `a000000000000009 | ${SID} | complexity | undecidable | r`, ""].join("\n"));
  const logBefore = fs.readFileSync(sc.log);
  fx.jev().mode({ echo: true, capture: true, keyProbs: { s2_architecture: 0.9, s3_security: 0.2, s5_breaking: 0.2 } });
  const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, ["SIGNALS: none"]));
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.deepStrictEqual([r.kv("sha256_mismatch"), r.kv("inputs")], ["1", "1"], r.stdout);
  const states = fx.jevStates();
  assert.ok(!states.some((s) => s.includes("BODY-MARKER-bad") || s.includes("BODY-MARKER-undecidable")), "excluded inputs never reach Jev");
  assert.strictEqual(states.length, 1);
  assert.strictEqual(states[0].split("\n").filter((l) => l === "point: complexity-judge").length, 1, "header kept once");
  assert.ok(fs.readFileSync(sc.log).equals(logBefore), "the decision log is only read");
});
caseEnd();

caseBegin("jev-replay-complexity-failures", "bin/lib/jev-replay/complexity-mode.js");
test("Jev unreachable: jev_failed counted, exit 1, no row, claude never asked", () => {
  const sc = fx.scenario("cx-nojev");
  addLabelled(sc, "a00000000000000a", inputText("BODY-MARKER-nojev"));
  const labels = put(sc, "labels.md", `a00000000000000a | ${SID} | complexity | s2-needed | r\n`);
  const r = fx.replay(sc, args(sc, labels, 1), Object.assign(seqClaude(sc, ["SIGNALS: none"]), UNREACHABLE));
  assert.strictEqual(r.status, 1, `exit 1 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.deepStrictEqual([r.kv("jev_failed"), r.kv("runs_appended")], ["1", "0"], r.stdout);
  assert.strictEqual(fx.jsonl(sc.out).length, 0);
  assert.strictEqual(fx.claudeCalls(sc).length, 0);
});
test("claude call failed: llm_failed counted, exit 1, no row for that run", () => {
  const sc = fx.scenario("cx-noclaude");
  addLabelled(sc, "a00000000000000b", inputText("BODY-MARKER-noclaude"));
  const labels = put(sc, "labels.md", `a00000000000000b | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: LOW });
  const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, null));
  assert.strictEqual(r.status, 1, `exit 1 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.deepStrictEqual([r.kv("llm_failed"), r.kv("runs_appended")], ["1", "0"], r.stdout);
  assert.strictEqual(fx.jsonl(sc.out).length, 0);
});
caseEnd();

// The complexity-judge entry's true-side threshold is 0.7 and applyGate adopts at conf >= 0.7
// (minus a float epsilon), so p_s2 0.7 is adopted by Jev; 0.69 and 0.5 are delegated.
caseBegin("jev-replay-complexity-gate-boundary", "bin/lib/jev-replay/complexity-mode.js");
for (const [p, adoptedBy, calls] of [[0.7, "jev", 0], [0.69, "llm", 1], [0.5, "llm", 1]]) {
  test(`Jev p_s2 ${p}: adopted_by ${adoptedBy}, claude called ${calls} time(s)`, () => {
    const sc = fx.scenario("cx-boundary");
    addLabelled(sc, "a00000000000000c", inputText(`BODY-MARKER-boundary-${p}`));
    const labels = put(sc, "labels.md", `a00000000000000c | ${SID} | complexity | s2-needed | r\n`);
    fx.jev().mode({ echo: true, capture: true, keyProbs: { s2_architecture: p, s3_security: 0.2, s5_breaking: 0.2 } });
    const r = fx.replay(sc, args(sc, labels, 1), seqClaude(sc, ["SIGNALS: S2-architecture"]));
    assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
    assert.strictEqual(fx.claudeCalls(sc).length, calls);
    const [x] = fx.jsonl(sc.out);
    assert.deepStrictEqual([x.adopted_by, x.s2], [adoptedBy, true]);
    assert.ok(near(x.jev_p_s2, p), `jev_p_s2 ${x.jev_p_s2}`);
  });
}
caseEnd();

// Assumed: a rerun on the same --out appends only the runs it lacks (no duplicate run row) and,
// with every run present, asks neither Jev nor claude.
caseBegin("jev-replay-complexity-resume", "bin/lib/jev-replay/complexity-mode.js");
test("a claude failure leaves its run missing; the rerun fills only that run; a complete rerun calls nothing", () => {
  const sc = fx.scenario("cx-resume");
  addLabelled(sc, "a00000000000000d", inputText("BODY-MARKER-resume"));
  const labels = put(sc, "labels.md", `a00000000000000d | ${SID} | complexity | s2-needed | r\n`);
  fx.jev().mode({ echo: true, capture: true, keyProbs: LOW });
  const first = fx.replay(sc, args(sc, labels, 2), seqClaude(sc, ["SIGNALS: S2-architecture", null]));
  assert.strictEqual(first.status, 1, `exit 1 (stdout: ${first.stdout} stderr: ${first.stderr})`);
  assert.deepStrictEqual([first.kv("llm_failed"), first.kv("runs_appended")], ["1", "1"], first.stdout);
  assert.deepStrictEqual(fx.jsonl(sc.out).map((x) => x.run), [1]);
  const jevBefore = fx.jevStates().length;
  const claudeBefore = fx.claudeCalls(sc).length;
  const second = fx.replay(sc, args(sc, labels, 2), seqClaude(sc, ["SIGNALS: S2-architecture"]));
  assert.strictEqual(second.status, 0, `exit 0 (stdout: ${second.stdout} stderr: ${second.stderr})`);
  assert.strictEqual(second.kv("runs_appended"), "1", second.stdout);
  assert.deepStrictEqual(fx.jsonl(sc.out).map((x) => x.run).sort(), [1, 2], "no duplicate run row");
  assert.strictEqual(fx.jevStates().length - jevBefore, 1, "Jev asked for the missing run only");
  assert.strictEqual(fx.claudeCalls(sc).length - claudeBefore, 1, "claude asked for the missing run only");
  const jevDone = fx.jevStates().length;
  const claudeDone = fx.claudeCalls(sc).length;
  const third = fx.replay(sc, args(sc, labels, 2), seqClaude(sc, ["SIGNALS: S2-architecture"]));
  assert.strictEqual(third.status, 0, `exit 0 (stdout: ${third.stdout} stderr: ${third.stderr})`);
  assert.strictEqual(third.kv("runs_appended"), "0", third.stdout);
  assert.strictEqual(fx.jsonl(sc.out).length, 2, "a complete rerun appends nothing");
  assert.deepStrictEqual([fx.jevStates().length, fx.claudeCalls(sc).length], [jevDone, claudeDone], "a complete rerun asks neither Jev nor claude");
});
caseEnd();

// Assumed --summary kv: labels_sha256, misses (s2-needed inputs with S2 missing in any run,
// unresolved included; an input without rows is no miss), misses_unresolved, s0 (runs), s2_rate
// (runs with S2 / runs, decimal), not_needed_undecidable (s2-not-needed inputs with an S0 run),
// s2_needed_replayed (s2-needed inputs with >= 1 row), adopted_jev / adopted_llm /
// adopted_short_circuit_llm (runs), p_bucket_00_30 / p_bucket_30_50 / p_bucket_50_70 /
// p_bucket_70_100 (runs by jev_p_s2: [0,.3) [.3,.5) [.5,.7) [.7,1]). Calls nothing, appends nothing.
caseBegin("jev-replay-complexity-summary", "bin/lib/jev-replay/summary.js");
test("--summary: one dropped S2 run is a miss, unresolved counted in misses, S0 apart, S2 rate over runs", () => {
  const sc = fx.scenario("cx-summary");
  const T = (d) => `b${d.repeat(15)}`;
  // Ticket 5 is s2-needed but has no row: it is neither replayed nor a miss.
  const LBL = { 1: "s2-needed", 2: "s2-needed", 3: "s2-not-needed", 4: "s2-needed", 5: "s2-needed" };
  const labels = put(sc, "labels.md", Object.entries(LBL).map(([d, l]) => `${T(d)} | ${SID} | complexity | ${l} | r`).join("\n") + "\n");
  const lsha = fx.sha(fs.readFileSync(labels));
  const row = (d, run, s2, extra = {}) => Object.assign({ labels_sha256: lsha, input_sha256: d.repeat(64), ticket: T(d), session: SID, stage: "complexity",
    label: LBL[d], mode: "complexity", run, retry: 0, jev_p_s2: 0.2, adopted_by: "llm", s2, s0: false, unresolved: false, model: "opus" }, extra);
  const U = { retry: 1, s0: true, unresolved: true };
  const rows = [
    row("1", 1, true), row("1", 2, true), row("1", 3, false, { jev_p_s2: 0.65 }),
    row("2", 1, true), row("2", 2, false, U), row("2", 3, true),
    row("3", 1, false), row("3", 2, false, { s0: true }), row("3", 3, false),
    row("4", 1, true, { adopted_by: "jev", jev_p_s2: 0.9 }), row("4", 2, true, { adopted_by: "short-circuit-llm" }), row("4", 3, true),
  ];
  fs.writeFileSync(sc.out, rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const outBefore = fs.readFileSync(sc.out);
  const r = fx.replay(sc, args(sc, labels, 3, ["--summary"]), UNREACHABLE);
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(r.kv("labels_sha256"), lsha, r.stdout);
  assert.deepStrictEqual([r.kv("misses"), r.kv("misses_unresolved"), r.kv("s0"), r.kv("not_needed_undecidable")], ["2", "1", "2", "1"], r.stdout);
  assert.ok(Math.abs(Number(r.kv("s2_rate")) - 7 / 12) < 0.005, `s2_rate ${r.kv("s2_rate")}`);
  const WANT = { s2_needed_replayed: "3", adopted_jev: "1", adopted_llm: "10", adopted_short_circuit_llm: "1",
    p_bucket_00_30: "10", p_bucket_30_50: "0", p_bucket_50_70: "1", p_bucket_70_100: "1" };
  for (const [k, v] of Object.entries(WANT)) assert.strictEqual(r.kv(k), v, `${k}: ${r.stdout}`);
  assert.ok(fs.readFileSync(sc.out).equals(outBefore), "--summary appends nothing");
  assert.strictEqual(fx.claudeCalls(sc).length, 0, "--summary never calls claude");
});
test("--summary without rows: misses 0, exit 0", () => {
  const sc = fx.scenario("cx-summary-empty");
  const labels = put(sc, "labels.md", `c000000000000001 | ${SID} | complexity | s2-needed | r\n`);
  const r = fx.replay(sc, args(sc, labels, 3, ["--summary"]), UNREACHABLE);
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(r.kv("misses"), "0", r.stdout);
});
caseEnd();

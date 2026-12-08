"use strict";
// Tests: bin/lib/jev-replay/labels.js, bin/lib/jev-replay/inputs.js, bin/lib/jev-replay/results.js
// Tags: TL2, bin, jev, jev-replay, replay, labels, sha256, resume, judgment-header, table-driven, markdown-table, scope:issue-specific, pwsh-not-required
// #2985 D5: the replay tool's module contract — the label file parser, the input checks (sha256,
// an existing `point:` header line, the D1 header inserted after `stage:`), and the resume rule
// (a run whose result is in the output JSONL is not called again). The CLI lives in
// tests/bin/feature-2985-jev-replay-cli.js, the metrics in feature-2985-jev-replay-metrics.js.
// TL3 gap (what this test does NOT catch):
// - a real replay against Jev and `claude -p` (run once by hand for the PR, D4 / D9)
// lang-check: ignore -- the Japanese label reasons in the fixtures mirror real labels files written under PLAN_LANG.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const REPO = path.resolve(__dirname, "..", "..");
const LIB = path.join(REPO, "bin", "lib", "jev-replay");
const JEV_INPUT_JS = path.join(REPO, "hooks", "lib", "jev", "two-stage", "jev-input.js");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2985-replay-"));
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

// Loaded per test, so a module that does not exist yet fails each case by name.
const mod = (name) => require(path.join(LIB, `${name}.js`));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const put = (name, text) => { const f = path.join(ROOT, name); fs.writeFileSync(f, text); return f; };

caseBegin("jev-replay-labels-parse", "bin/lib/jev-replay/labels.js");
const T = "0123456789abcdef";
const S = "11111111-2222-4333-8444-555555555555";
const row = (stage, label, reason) => ({ ticket: T, session: S, stage, label, reason });
const LABEL_ROWS = [
  ["one line", `${T} | ${S} | outline | skip-right | detail.md: 決定なし\n`, [row("outline", "skip-right", "detail.md: 決定なし")]],
  ["all three labels, CRLF", `${T} | ${S} | outline | skip-wrong | a\r\n${T} | ${S} | complexity | undecidable | b\r\n${T} | ${S} | complexity | skip-right | c\r\n`,
    [row("outline", "skip-wrong", "a"), row("complexity", "undecidable", "b"), row("complexity", "skip-right", "c")]],
  ["headings, prose and blank lines are skipped", `# Labels\n\nFixed before the replay.\n\n${T} | ${S} | outline | skip-right | x\n`, [row("outline", "skip-right", "x")]],
  ["a | inside the reason stays in the reason", `${T} | ${S} | outline | skip-wrong | outline.md: A | B を比較\n`, [row("outline", "skip-wrong", "outline.md: A | B を比較")]],
  ["empty file", "", []],
];
for (const [name, text, want] of LABEL_ROWS) {
  test(`parseLabels: ${name}`, () => assert.deepStrictEqual(mod("labels").parseLabels(text), want));
}
const LABEL_ERRORS = [
  ["an unknown label", `${T} | ${S} | outline | skip-maybe | x\n`],
  ["a label in another case", `${T} | ${S} | outline | Skip-Right | x\n`],
  ["four fields", `${T} | ${S} | outline | skip-right\n`],
  ["an empty label", `${T} | ${S} | outline |  | x\n`],
  ["an empty session", `${T} |  | outline | skip-right | x\n`],
];
for (const [name, text] of LABEL_ERRORS) {
  test(`parseLabels throws on ${name}`, () => {
    const { parseLabels } = mod("labels"); // outside assert.throws: a missing module is not a pass
    assert.throws(() => parseLabels(text));
  });
}
caseEnd();

// #2720: a label file may be a markdown document. A `|`-led line is a table row; only a table whose
// header starts ticket | session | stage | label holds labels, every other table is skipped.
caseBegin("jev-replay-labels-markdown-tables", "bin/lib/jev-replay/labels.js");
const H64 = "c".repeat(64);
const HEAD = "| ticket | session | stage | label | reason | input sha256 |\n|---|---|---|---|---|---|\n";
const md = (stage, label, reason) => `| ${T} | ${S} | ${stage} | ${label} | ${reason} | ${H64} |\n`;
const COUNTS = "| stage | s2-needed | s2-not-needed | undecidable | 計 |\n|---|---|---|---|---|\n| complexity | 78 (67 session) | 1 (1 session) | 17 (17 session) | 96 |\n";
const EXCERPT = "# #2720 complexity ラベル\n\n- 対象: complexity 段の入力 96 件\n- 判定者: 人手\n\n## 集計\n\n" + COUNTS +
  "\n## ラベル\n\n" + HEAD + md("complexity", "s2-needed", "新しい hook の境界を決める") + md("complexity", "undecidable", "intent.md が欠落") + "\n";
const MD_ROWS = [
  ["a label table with an input sha256 column", HEAD + md("complexity", "s2-needed", "設計判断あり") + md("complexity", "s2-not-needed", "typo 修正"),
    [["complexity", "s2-needed", "設計判断あり"], ["complexity", "s2-not-needed", "typo 修正"]]],
  ["a counts table before the label table is skipped", COUNTS + "\n" + HEAD + md("complexity", "undecidable", "u"), [["complexity", "undecidable", "u"]]],
  ["a header in another case with extra spaces and an aligned separator",
    `|  Ticket |SESSION| Stage  | LABEL | Reason |\n|:---|---:|:---:|---|---|\n| ${T} | ${S} | complexity | s2-needed | r |\n`, [["complexity", "s2-needed", "r"]]],
  ["two label tables separated by prose", HEAD + md("complexity", "s2-needed", "a") + "\nwrite-code の表:\n\n" + HEAD + md("write-code", "s2-not-needed", "b"),
    [["complexity", "s2-needed", "a"], ["write-code", "s2-not-needed", "b"]]],
  ["a counts table, a complexity table and a write-code table", COUNTS + "\n" + HEAD + md("complexity", "s2-needed", "a") + "\n" + HEAD + md("write-code", "undecidable", "b"),
    [["complexity", "s2-needed", "a"], ["write-code", "undecidable", "b"]]],
  ["a label table with a header only", HEAD, []],
  ["a counts table alone", COUNTS, []],
  ["plain rows still parse, a | in the reason intact", `${T} | ${S} | complexity | s2-needed | A | B を比較\n`, [["complexity", "s2-needed", "A | B を比較"]]],
  ["a realistic excerpt of the #2720 label file", EXCERPT, [["complexity", "s2-needed", "新しい hook の境界を決める"], ["complexity", "undecidable", "intent.md が欠落"]]],
  ["the realistic excerpt with CRLF line endings", EXCERPT.replace(/\n/g, "\r\n"), [["complexity", "s2-needed", "新しい hook の境界を決める"], ["complexity", "undecidable", "intent.md が欠落"]]],
  // Label-looking rows outside a proper label header are skipped, never read as mis-columned rows.
  ["label-looking rows with no header row", md("complexity", "s2-needed", "a") + md("complexity", "undecidable", "b") + md("write-code", "s2-not-needed", "c"), []],
  ["a header with session before ticket", "| session | ticket | stage | label | reason |\n|---|---|---|---|---|\n" + md("complexity", "s2-needed", "a"), []],
  ["a header led by a Japanese column", "| チケット | session | stage | label | reason |\n|---|---|---|---|---|\n" + md("complexity", "s2-needed", "a"), []],
  ["a non-label table beside a label table", "| session | ticket | stage | label | reason |\n|---|---|---|---|---|\n" + md("complexity", "s2-needed", "x") + "\n" + HEAD + md("complexity", "undecidable", "y"),
    [["complexity", "undecidable", "y"]]],
];
for (const [name, text, want] of MD_ROWS) {
  test(`parseLabels(markdown): ${name}`, () => {
    const { parseLabels, COMPLEXITY_LABELS } = mod("labels");
    const got = parseLabels(text, COMPLEXITY_LABELS);
    assert.deepStrictEqual(got.map((r) => [r.ticket, r.session, r.stage, r.label]), want.map(([stage, label]) => [T, S, stage, label]), name);
    // Whether the reason also holds the trailing columns is left open; it starts with the reason cell.
    want.forEach(([, , reason], i) => assert.ok(got[i].reason.startsWith(reason), `${name}: reason "${got[i].reason}"`));
  });
}
const MD_ERRORS = [
  ["an empty ticket cell", `|  | ${S} | complexity | s2-needed | r | ${H64} |\n`],
  ["an empty session cell", `| ${T} |  | complexity | s2-needed | r | ${H64} |\n`],
  ["an empty stage cell", `| ${T} | ${S} |  | s2-needed | r | ${H64} |\n`],
  ["a label outside the allowed set", md("complexity", "skip-right", "r")],
  ["a row of four cells", `| ${T} | ${S} | complexity | s2-needed |\n`],
];
for (const [name, bad] of MD_ERRORS) {
  test(`parseLabels(markdown) throws with the line number on ${name}`, () => {
    const { parseLabels, COMPLEXITY_LABELS } = mod("labels");
    // Line 3 is the first data row after the header and the separator.
    assert.throws(() => parseLabels(HEAD + bad, COMPLEXITY_LABELS), /line 3\b/, name);
  });
}
caseEnd();

caseBegin("jev-replay-inputs-verify-and-header", "bin/lib/jev-replay/inputs.js");
const OLD = "stage: complexity\nintent: full\nissue body: full\nsources:\nintent.md\nsources_unavailable: -\n\n## intent\npoint: not a header line\n";
test("verifyInput: match -> ok, missing -> missing, other bytes -> sha256-mismatch", () => {
  const { verifyInput } = mod("inputs");
  const f = put("input-a.md", OLD);
  const want = sha(Buffer.from(OLD, "utf8"));
  assert.deepStrictEqual(verifyInput(f, want), { ok: true, reason: null });
  assert.deepStrictEqual(verifyInput(path.join(ROOT, "no-such-input.md"), want), { ok: false, reason: "missing" });
  assert.deepStrictEqual(verifyInput(f, sha("other")), { ok: false, reason: "sha256-mismatch" });
  const crlf = put("input-crlf.md", OLD.replace(/\n/g, "\r\n"));
  assert.deepStrictEqual(verifyInput(crlf, want), { ok: false, reason: "sha256-mismatch" }, "bytes, not normalized text");
});
test("hasPointLine: only a header `point:` line counts", () => {
  const { hasPointLine } = mod("inputs");
  assert.strictEqual(hasPointLine(OLD), false, "a body line starting with point: is not the header");
  assert.strictEqual(hasPointLine(OLD.replace("stage: complexity\n", "stage: complexity\npoint: outline-skip\n")), true);
});
const INSERTS = [
  ["outline-skip", "outline"],
  ["detail-skip", "detail"],
  ["complexity-judge", undefined],
];
for (const [point, target] of INSERTS) {
  test(`insertHeaderLines(${point}): judgmentHeaderLines right after stage:, the rest byte-equal`, () => {
    const { insertHeaderLines } = mod("inputs");
    const { judgmentHeaderLines } = require(JEV_INPUT_JS);
    const lines = judgmentHeaderLines(point, target);
    const want = OLD.replace("stage: complexity\n", `stage: complexity\n${lines.join("\n")}\n`);
    assert.strictEqual(insertHeaderLines(OLD, point, target), want);
  });
}
test("insertHeaderLines refuses a text without a leading stage: line or with a point: line", () => {
  const { insertHeaderLines, hasPointLine } = mod("inputs");
  assert.throws(() => insertHeaderLines("intent: full\n\nbody\n", "outline-skip", "outline"));
  const done = insertHeaderLines(OLD, "outline-skip", "outline");
  assert.strictEqual(hasPointLine(done), true);
  assert.throws(() => insertHeaderLines(done, "outline-skip", "outline"), "a header line is never inserted twice");
});
caseEnd();

caseBegin("jev-replay-resume-skips-recorded-runs", "bin/lib/jev-replay/results.js");
const A = "a".repeat(64);
const B = "b".repeat(64);
test("readDone: one key per recorded (input_sha256, variant, run); a broken line is ignored", () => {
  const { readDone, runKey } = mod("results");
  const out = put("done.jsonl", [
    JSON.stringify({ input_sha256: A, variant: "without", run: 1, p: { so_c1: 0.5 } }),
    "{broken json",
    JSON.stringify({ input_sha256: A, variant: "with", run: 2, p: { so_c1: 0.6 } }),
    "",
  ].join("\n"));
  const done = readDone(out);
  assert.strictEqual(done.size, 2);
  assert.ok(done.has(runKey({ input_sha256: A, variant: "without", run: 1 })));
  assert.ok(done.has(runKey({ input_sha256: A, variant: "with", run: 2 })));
  assert.ok(!done.has(runKey({ input_sha256: A, variant: "with", run: 1 })), "another run is another key");
  assert.notStrictEqual(runKey({ input_sha256: A, variant: "with", run: 1 }), runKey({ input_sha256: A, variant: "without", run: 1 }));
  assert.strictEqual(readDone(path.join(ROOT, "no-such.jsonl")).size, 0, "no output file yet: nothing done");
});
// A run is done only when its line carries the result: `p` an object of at least one key whose
// values are numbers in [0, 1] or null, and, on a `mode: "rubric"` line, `llm` as null (not asked)
// or an object with a string `status`. Any other line is re-run, valid JSON or not.
const P = { so_c1: 0.5 };
const NOT_DONE = [
  ["no p", { input_sha256: A, variant: "with", run: 1 }],
  ["p null", { input_sha256: A, variant: "with", run: 1, p: null }],
  ["p an array", { input_sha256: A, variant: "with", run: 1, p: [0.5] }],
  ["p empty", { input_sha256: A, variant: "with", run: 1, p: {} }],
  ["a p value out of range", { input_sha256: A, variant: "with", run: 1, p: { so_c1: 1.5 } }],
  ["a p value a string", { input_sha256: A, variant: "with", run: 1, p: { so_c1: "0.5" } }],
  ["a rubric line without llm", { input_sha256: A, variant: "rubric", run: 1, mode: "rubric", p: P }],
  ["a rubric line whose llm has no status", { input_sha256: A, variant: "rubric", run: 1, mode: "rubric", p: P, llm: {} }],
];
for (const [name, line] of NOT_DONE) {
  test(`readDone: a line with ${name} is not done, so pendingRuns calls it again`, () => {
    const { readDone, pendingRuns } = mod("results");
    const out = put(`not-done-${name.replace(/\W+/g, "-")}.jsonl`, JSON.stringify(line) + "\n");
    assert.strictEqual(readDone(out).size, 0);
    assert.deepStrictEqual(pendingRuns(out, [{ input_sha256: A, variant: line.variant }], 1), [{ input_sha256: A, variant: line.variant, run: 1 }]);
  });
}
test("readDone: a rubric line with llm null or with a status, and a p holding null, are done", () => {
  const { readDone } = mod("results");
  const out = put("done-rubric.jsonl", [
    { input_sha256: A, variant: "rubric", run: 1, mode: "rubric", p: P, llm: null },
    { input_sha256: A, variant: "rubric", run: 2, mode: "rubric", p: P, llm: { status: "parse-fallback" } },
    { input_sha256: A, variant: "with", run: 3, mode: "header", p: { so_c1: null, so_c2: 0 } },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  assert.strictEqual(readDone(out).size, 3);
});
test("pendingRuns: runs 1..n of each item minus the recorded ones, in item then run order", () => {
  const { pendingRuns } = mod("results");
  const out = put("pending.jsonl", [
    JSON.stringify({ input_sha256: A, variant: "before", run: 1, p: P }),
    JSON.stringify({ input_sha256: A, variant: "before", run: 3, p: P }),
    JSON.stringify({ input_sha256: B, variant: "after", run: 2, p: P }),
  ].join("\n") + "\n");
  const items = [{ input_sha256: A, variant: "before" }, { input_sha256: B, variant: "before" }, { input_sha256: B, variant: "after" }];
  assert.deepStrictEqual(pendingRuns(out, items, 3), [
    { input_sha256: A, variant: "before", run: 2 },
    { input_sha256: B, variant: "before", run: 1 },
    { input_sha256: B, variant: "before", run: 2 },
    { input_sha256: B, variant: "before", run: 3 },
    { input_sha256: B, variant: "after", run: 1 },
    { input_sha256: B, variant: "after", run: 3 },
  ]);
  const full = put("full.jsonl", [1, 2, 3].map((run) => JSON.stringify({ input_sha256: A, variant: "before", run, p: P })).join("\n"));
  assert.deepStrictEqual(pendingRuns(full, [{ input_sha256: A, variant: "before" }], 3), [], "a finished item is not called again");
});
caseEnd();

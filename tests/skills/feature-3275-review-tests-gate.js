"use strict";
// tests/skills/feature-3275-review-tests-gate.js
// Tests: skills/review-tests/scripts/gate.js, skills/review-tests/scripts/gate/classify.js, skills/review-tests/scripts/gate/format.js, skills/review-tests/scripts/gate/run.js
// Tags: TL2, review-tests, append-vs-new, dup-group-keep, time-tier, unsupported-language, heavy-test, language-coverage, scope:issue-specific, issue-3275
// #3275 commit 5: gate.js replaces RT-0 and RT-1a..1d. It splits its findings into settled HIGH gaps
// (decided by the table columns alone) and rows needing judgement, which it never counts as HIGH and
// returns with a pointer to skills/_shared/test-design/append-vs-new.md instead of a copy of its criteria.
// TL3 gap: the fork's LLM judging the judge rows and the live review-tests.unsupported-language dialog.
// Mitigation: the classification is pure and pinned here row by row; the dialog ID is pinned below.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Assumed API of gate.js (module exports, plus a CLI):
//   classifyAppendRows(tsv, {tagsOf}) -> {high: [{kind, query, row}], judge: [{kind, query, row, pointer}]}
//     over bin/find-tests-for-source.sh --test-file --with-language --with-time rows; tagsOf(query) -> the
//     file's `# Tags:` string. HIGH kinds: missed-append-target, unvalidated-dup-group-keep. Judge kinds:
//     dup-group-keep, language-differs, time-unverifiable, unsupported-language; pointer names append-vs-new.md.
//   classifyHeavy(text) -> {high, advisory}: check-heavy-tests.sh lines; HARD without shrinks=yes is HIGH.
//   classifyCoverage(text) -> {high}: test-language-coverage rows; uncovered-language / unsupported are HIGH.
//   formatGate(result) -> directive text: ACTION=ask_user with review-tests.unsupported-language when such a
//     judge row exists, and HIGH_COUNT=<settled HIGH count> always. CLI: unknown arg / bad --session -> exit 2.
const ROOT = path.resolve(__dirname, "..", "..");
const GATE = path.join(ROOT, "skills", "review-tests", "scripts", "gate.js");
const POINTER = "skills/_shared/test-design/append-vs-new.md";

// row(cols) -> one TSV row: query verdict reason target target_lines candidates viable excluded languages shapes time.
const row = (c) => [c.q, c.verdict, c.reason, c.target || "-", c.lines || "-", c.cands || "-", c.viable || "-",
  c.excluded || "-", c.langs || "node", c.shapes || "-", c.time || "-"].join("\t");
const NEW_JS = "tests/skills/new-case.js";
const OLD_JS = "tests/skills/old-case.js";
const OLD_SH = "tests/skills/old-case.sh";
const ROWS = {
  missed: row({ q: NEW_JS, verdict: "append", reason: "exact", target: OLD_JS, lines: "40", cands: `${OLD_JS}\\,40\\,0`, viable: `${OLD_JS}\\,40\\,0`, time: `${OLD_JS}:-:median:5` }),
  langDiff: row({ q: NEW_JS, verdict: "append", reason: "exact", target: OLD_SH, lines: "40", cands: `${OLD_SH}\\,40\\,0`, viable: `${OLD_SH}\\,40\\,0`, time: `${OLD_SH}:-:median:5` }),
  timeUnknown: row({ q: NEW_JS, verdict: "append", reason: "exact", target: OLD_JS, lines: "40", cands: `${OLD_JS}\\,40\\,0`, viable: `${OLD_JS}\\,40\\,0`, time: `${OLD_JS}:?:-:0` }),
  timeHard: row({ q: NEW_JS, verdict: "new", reason: "time-hard-limit", cands: `${OLD_JS}\\,40\\,0`, excluded: `${OLD_JS}\\,40\\,0`, time: `${OLD_JS}:HARD:median:5` }),
  noCandidate: row({ q: NEW_JS, verdict: "new", reason: "no-candidate" }),
  unsupported: row({ q: NEW_JS, verdict: "skipped", reason: "unsupported-language:src/a.go", langs: "unsupported" }),
};
const KEEP = "TL2, scope:issue-specific, dup-group-keep:time-hard-limit";
const PLAIN = "TL2, scope:issue-specific";
const load = () => require(GATE);
const kinds = (list) => list.map((e) => e.kind).sort();

caseBegin("append-rows-settled-and-judge", "skills/review-tests/scripts/gate.js");
test("a same-language viable candidate is a settled HIGH missed-append-target", () => {
  const r = load().classifyAppendRows(ROWS.missed, { tagsOf: () => PLAIN });
  assert.deepStrictEqual(kinds(r.high), ["missed-append-target"]);
  assert.deepStrictEqual(r.judge, []);
  assert.strictEqual(r.high[0].query, NEW_JS);
});
test("a candidate in another language is a judge row, never HIGH", () => {
  const r = load().classifyAppendRows(ROWS.langDiff, { tagsOf: () => PLAIN });
  assert.deepStrictEqual(r.high, []);
  assert.deepStrictEqual(kinds(r.judge), ["language-differs"]);
});
test("a viable candidate whose time tier is ? is unverifiable, never a gap", () => {
  const r = load().classifyAppendRows(ROWS.timeUnknown, { tagsOf: () => PLAIN });
  assert.deepStrictEqual(r.high, []);
  assert.deepStrictEqual(kinds(r.judge), ["time-unverifiable"]);
});
test("a dup-group-keep tag over an excluded candidate is a judge row (the claim to validate)", () => {
  const r = load().classifyAppendRows(ROWS.timeHard, { tagsOf: () => KEEP });
  assert.deepStrictEqual(r.high, []);
  assert.deepStrictEqual(kinds(r.judge), ["dup-group-keep"]);
});
test("a dup-group-keep tag with excluded `-` is a settled HIGH (no candidate ever existed)", () => {
  const r = load().classifyAppendRows(ROWS.noCandidate, { tagsOf: () => KEEP });
  assert.deepStrictEqual(kinds(r.high), ["unvalidated-dup-group-keep"]);
  assert.deepStrictEqual(r.judge, []);
});
test("an untagged new file with no candidate is clean", () => {
  const r = load().classifyAppendRows(ROWS.noCandidate, { tagsOf: () => PLAIN });
  assert.deepStrictEqual(r.high, []);
  assert.deepStrictEqual(r.judge, []);
});
test("an unsupported-language row is a judge row", () => {
  const r = load().classifyAppendRows(ROWS.unsupported, { tagsOf: () => PLAIN });
  assert.deepStrictEqual(r.high, []);
  assert.deepStrictEqual(kinds(r.judge), ["unsupported-language"]);
});
test("every judge row points at append-vs-new.md and carries its row", () => {
  const all = [ROWS.langDiff, ROWS.timeUnknown, ROWS.timeHard, ROWS.unsupported].join("\n");
  const r = load().classifyAppendRows(all, { tagsOf: () => KEEP });
  assert.strictEqual(r.judge.length, 4, JSON.stringify(r.judge));
  for (const j of r.judge) {
    assert.ok(String(j.pointer).includes(POINTER), `pointer of ${j.kind}: ${j.pointer}`);
    assert.ok(j.row, `${j.kind} carries its row`);
  }
});
caseEnd();

caseBegin("heavy-and-coverage-gates", "skills/review-tests/scripts/gate.js");
test("heavy: HARD is HIGH unless shrinks=yes; WARN is advisory only", () => {
  const text = [
    "HEAVY: tests/a.sh tier=HARD basis=median samples=5 median=200 host=h shrinks=no",
    "HEAVY: tests/b.sh tier=HARD basis=median samples=5 median=200 host=h shrinks=yes",
    "HEAVY: tests/c.sh tier=WARN basis=median samples=5 median=90 host=h shrinks=no",
  ].join("\n");
  const r = load().classifyHeavy(text);
  assert.strictEqual(r.high.length, 1);
  assert.ok(String(r.high[0].row || r.high[0]).includes("tests/a.sh"));
  assert.strictEqual(r.advisory.length, 2);
});
test("coverage: uncovered-language and unsupported are HIGH, no-tests and ok are not", () => {
  const text = ["a.js\tnode\t-\tuncovered-language", "b.go\t-\t-\tunsupported", "c.sh\tbash\t-\tno-tests", "d.js\tnode\tt.js\tok"].join("\n");
  assert.strictEqual(load().classifyCoverage(text).high.length, 2);
});
caseEnd();

caseBegin("gate-directive-and-cli", "skills/review-tests/scripts/gate.js");
test("an unsupported-language judge row asks the user with review-tests.unsupported-language", () => {
  const g = load();
  const out = g.formatGate({ append: g.classifyAppendRows(ROWS.unsupported, { tagsOf: () => PLAIN }), heavy: { high: [], advisory: [] }, coverage: { high: [] } });
  assert.match(out, /^ACTION=ask_user$/m);
  assert.ok(out.includes("review-tests.unsupported-language"), out);
});
test("HIGH_COUNT counts settled HIGH rows only, never judge rows", () => {
  const g = load();
  const append = g.classifyAppendRows([ROWS.missed, ROWS.langDiff, ROWS.timeUnknown].join("\n"), { tagsOf: () => PLAIN });
  const heavy = g.classifyHeavy("HEAVY: tests/a.sh tier=HARD basis=median samples=5 median=200 host=h shrinks=no");
  const coverage = g.classifyCoverage("b.go\t-\t-\tunsupported");
  assert.match(g.formatGate({ append, heavy, coverage }), /^HIGH_COUNT=3$/m);
});
test("CLI: an unknown argument or a malformed --session exits 2", () => {
  for (const args of [["--bogus"], ["--session", "a;b"]]) {
    const r = spawnSync(process.execPath, [GATE, ...args], { cwd: ROOT, env: Object.assign({}, process.env, { AGENTS_MAIN_ROOT: ROOT }), encoding: "utf8", timeout: 60000 });
    assert.strictEqual(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
  }
});
caseEnd();

caseBegin("gate-points-never-copies-criteria", "skills/review-tests/scripts/gate.js");
test("gate.js (and a gate/ module dir) carries no append-vs-new criterion wording", () => {
  const files = [GATE];
  const dir = path.join(path.dirname(GATE), "gate");
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) files.push(path.join(dir, f));
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    for (const phrase of ["is not an opt-out", "is a claim, not an indulgence", "Size never makes a new file", "never justify a new file"]) {
      assert.ok(!text.includes(phrase), `${path.basename(f)} copies "${phrase}"`);
    }
  }
});
caseEnd();

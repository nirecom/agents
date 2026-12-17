"use strict";
// tests/skills/feature-3275-review-tests-gate.js
// Tests: skills/review-tests/scripts/gate.js, skills/review-tests/scripts/gate/classify.js, skills/review-tests/scripts/gate/format.js, skills/review-tests/scripts/gate/run.js
// Tags: TL2, review-tests, append-vs-new, dup-group-keep, time-tier, unsupported-language, heavy-test, language-coverage, scope:issue-specific, issue-3275
// #3275 commit 5: gate.js replaces RT-0 and RT-1a..1d. It splits its findings into settled HIGH gaps
// (decided by the table columns alone) and rows needing judgement, which it never counts as HIGH and
// returns with a pointer to skills/_shared/test-design/append-vs-new.md instead of a copy of its criteria.
// TL3 gap: the fork's LLM judging the judge rows and the live review-tests.unsupported-language dialog.
// Mitigation: the classification is pure and pinned here row by row; the dialog ID is pinned below.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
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

// gate.js finds its helpers from its own tree, so the CLI cases run a copy of it whose helpers are stubs.
// Each stub logs `<name>|<worktree or elsewhere>|<args>`, then replays its output and exit code.
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3275gate-"));
after(() => {
  restore();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort on Windows */ }
});
const TREE = path.join(TMP, "tree");
const WT = path.join(TMP, "wt").replace(/\\/g, "/");
const LOG = path.join(TMP, "calls.log").replace(/\\/g, "/");
const SID = "sid-3275-gate";
const KEEP_JS = "tests/skills/keep-case.js";
const HEAVY_HARD = "HEAVY: tests/a.sh tier=HARD basis=median samples=5 median=200 host=h shrinks=no";
const HEAVY_WARN = "HEAVY: tests/c.sh tier=WARN basis=median samples=5 median=90 host=h shrinks=no";
const MARKER_HIGH = `HIGH: ${NEW_JS} (2 paths in // Tests: header, no caseBegin markers) code=MISSING_CASE_MARKERS`;
// What check-case-markers.sh can still print on exit 0 (hooks/lib/test-gates/case-markers.js).
const MARKER_WARN = `WARN: ${NEW_JS}: case records incomplete (caseEmbedRules deps failed) code=CASE_EMBED_DEPS_FAILED`;
const STUBS = {
  session: { rel: "bin/resolve-session-id", out: SID },
  worktree: { rel: "bin/resolve-worktree-path", out: WT },
  staged: { rel: "skills/review-tests/scripts/select-staged-files.sh", out: `src/new.js\n${NEW_JS}\n${KEEP_JS}\n` },
  append: { rel: "bin/find-tests-for-source.sh", out: [ROWS.missed, ROWS.langDiff, ROWS.timeHard.replace(NEW_JS, KEEP_JS), ""].join("\n") },
  markers: { rel: "bin/check-case-markers.sh", out: MARKER_HIGH + "\n", rc: 1 },
  heavy: { rel: "skills/review-tests/scripts/check-heavy-tests.sh", out: `${HEAVY_HARD}\n${HEAVY_WARN}\n` },
  coverage: { rel: "bin/test-language-coverage", out: "src/a.js\tnode\tbash\tuncovered-language\nsrc/b.js\tnode\tnode\tok\n" },
};

function buildTree() {
  for (const rel of ["skills/review-tests/scripts/gate.js", "skills/review-tests/scripts/gate", "bin/workflow/lib", POINTER]) {
    fs.cpSync(path.join(ROOT, rel), path.join(TREE, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(WT, "tests", "skills"), { recursive: true });
  fs.writeFileSync(path.join(WT, "wt-marker"), "");
  fs.writeFileSync(path.join(WT, NEW_JS), `// Tags: ${PLAIN}\n`);
  fs.writeFileSync(path.join(WT, KEEP_JS), `// Tags: ${KEEP}\n`);
}
// runGate(codes, outs) -> {status, stdout, stderr, calls}; codes = {<stub>: <exit code>}, 0 included, and
// outs = {<stub>: <stdout>} override that stub's defaults.
function runGate(codes = {}, outs = {}) {
  if (!fs.existsSync(TREE)) buildTree();
  for (const [name, s] of Object.entries(STUBS)) {
    const rc = codes[name] ?? (s.rc || 0);
    const file = path.join(TREE, s.rel);
    fs.writeFileSync(file + ".out", outs[name] ?? s.out);
    fs.writeFileSync(file, name === "coverage"
      ? `const fs = require("node:fs");
fs.appendFileSync(process.env.GATE_STUB_LOG, "${name}|" + (fs.existsSync("wt-marker") ? "worktree" : "elsewhere") + "|" + process.argv.slice(2).join(" ") + "\\n");
process.stdout.write(fs.readFileSync(__filename + ".out", "utf8"));
process.exitCode = ${rc};\n`
      : `#!/usr/bin/env bash
at=elsewhere; [ -f wt-marker ] && at=worktree
printf '%s|%s|%s\\n' ${name} "$at" "$*" >>"$GATE_STUB_LOG"
cat "$0.out"
exit ${rc}\n`);
  }
  fs.writeFileSync(LOG, "");
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: TREE, GATE_STUB_LOG: LOG });
  const r = spawnSync(process.execPath, [path.join(TREE, "skills/review-tests/scripts/gate.js")], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls: fs.readFileSync(LOG, "utf8").trim().split("\n") };
}
const valuesOf = (stdout, key) => stdout.split("\n").filter((l) => l.startsWith(key + "=")).map((l) => l.slice(key.length + 1));
const flat = (r) => r.replace(/\t/g, " | ");

caseBegin("gate-cli-normal-path", "skills/review-tests/scripts/gate.js");
test("CLI: every helper's findings reach stdout, and HIGH_COUNT leaves the judge rows out", () => {
  const r = runGate();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(["ACTION", "WORKTREE", "SESSION", "HIGH_COUNT"].map((k) => valuesOf(r.stdout, k)), [["done"], [WT], [SID], ["4"]], r.stdout);
  assert.deepStrictEqual(valuesOf(r.stdout, "HIGH"), [
    "missed-append-target " + flat(ROWS.missed),
    "case-markers " + MARKER_HIGH,
    "heavy-hard " + HEAVY_HARD,
    "coverage-uncovered-language src/a.js | node | bash | uncovered-language",
  ]);
  assert.deepStrictEqual(valuesOf(r.stdout, "JUDGE"), [
    `language-differs pointer=${POINTER} row=${flat(ROWS.langDiff)}`,
    `dup-group-keep pointer=${POINTER} row=${flat(ROWS.timeHard.replace(NEW_JS, KEEP_JS))}`,
  ]);
  assert.deepStrictEqual(valuesOf(r.stdout, "ADVISORY"), ["heavy-warn " + HEAVY_WARN]);
});
test("CLI: each helper gets its own arguments, and the checks run in the resolved worktree", () => {
  assert.deepStrictEqual(runGate().calls, [
    "session|elsewhere|",
    `worktree|elsewhere|--session ${SID}`,
    "staged|worktree|--added-only",
    `append|worktree|--with-language --with-time --test-file ${NEW_JS} --test-file ${KEEP_JS} --root ${WT}`,
    `markers|worktree|${NEW_JS} ${KEEP_JS}`,
    `heavy|worktree|--root ${WT}`,
    "coverage|worktree|--branch",
  ]);
});
test("CLI: markers helper exit 0 with only a WARN line -> done, no case-markers HIGH, later helpers still run", () => {
  const r = runGate({ markers: 0 }, { markers: MARKER_WARN + "\n" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual([valuesOf(r.stdout, "ACTION"), valuesOf(r.stdout, "HIGH_COUNT")], [["done"], ["3"]], r.stdout);
  assert.deepStrictEqual(valuesOf(r.stdout, "HIGH"), [
    "missed-append-target " + flat(ROWS.missed),
    "heavy-hard " + HEAVY_HARD,
    "coverage-uncovered-language src/a.js | node | bash | uncovered-language",
  ]);
  assert.deepStrictEqual(r.calls.map((c) => c.split("|")[0]).slice(-3), ["markers", "heavy", "coverage"]);
});
caseEnd();

caseBegin("gate-cli-helper-failure-blocks", "skills/review-tests/scripts/gate/run.js");
for (const [name, rc, reason] of [
  ["session", 3, "session-resolver-fault"], ["worktree", 2, "worktree-resolver-error"], ["staged", 4, "staged-listing-error"],
  ["append", 3, "find-tests-error"], ["append", 4, "test-lane-wait-cap"], ["markers", 2, "case-markers-error"],
  ["heavy", 2, "heavy-check-error"], ["coverage", 3, "coverage-error"],
]) {
  test(`CLI: ${name} helper exit ${rc} -> blocked ${reason}, no HIGH_COUNT`, () => {
    const r = runGate({ [name]: rc });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([valuesOf(r.stdout, "ACTION"), valuesOf(r.stdout, "REASON")], [["blocked"], [`'${reason}'`]], r.stdout);
    assert.deepStrictEqual([valuesOf(r.stdout, "HIGH_COUNT"), valuesOf(r.stdout, "HIGH")], [[], []]);
  });
}
caseEnd();

caseBegin("gate-points-never-copies-criteria","skills/review-tests/scripts/gate.js");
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

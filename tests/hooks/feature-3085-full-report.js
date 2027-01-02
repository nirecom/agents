"use strict";
// Tests: hooks/pre-commit.d/full-report.js, hooks/pre-commit.d/main.js, hooks/pre-commit.d/orchestrator.js, hooks/pre-commit.d/checks/agents-repo-gates.js, hooks/pre-commit.d/checks/tests-frontmatter.js, hooks/pre-commit.d/checks/size-gate.js, hooks/pre-commit.d/checks/code-lang.js, hooks/pre-commit.d/checks/comment-block-size.js, hooks/pre-commit.d/checks/prompt-extraction.js, hooks/lib/comment-block-review/report.js, hooks/lib/comment-block-review/review.js, bin/review-comment-block-size.d/cli.js
// Tags: feature-3085, pre-commit, pre-commit-node, full-report, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered;
// - the agents-repo gate checkers and the prompt-extraction checker are stubs.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, rowsOf, textOf, positions, cjk, HARD_TERM, WARN_TERM, GATES } = require("./feature-3085-full-report/world");
const { runCli } = require("./feature-3085-full-report/cli-run");
const { spawn } = require("node:child_process");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-full-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const GATE = "agents-repo-gate-";
const LANG_LINES = 12;
const BLOCKS = 7;
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const comments = (tag) => many(BLOCKS, (b) => `${many(14, (i) => `// ${tag} ${b} line ${i}`).join("\n")}\nconst ${tag}${b} = ${b};\n`).join("\n");
const ranges = many(BLOCKS, (b) => `L${(b - 1) * 16 + 1}-L${(b - 1) * 16 + 14}`);

const lang = `${many(LANG_LINES, cjk).join("\n")}\n`;
const MIXED = {
  "src/lang.js": lang,
  "src/one.js": comments("one"),
  "src/two.js": comments("two"),
  "src/long.js": `${many(620, (i) => `const v${i} = ${i};`).join("\n")}\n`,
  "scripts/nobit.sh": "#!/bin/bash\necho hi\n",
  "tests/hooks/feature-1-x.js": "\"use strict\";\nconsole.log(1);\n",
  "tests/hooks/feature-2-y.sh": "#!/bin/bash\n# Tests: src/long.js\n# Tags: TL2, scope:issue-specific\n. \"$(dirname \"$0\")/../lib/harness.sh\"\necho 1\n",
};
const TWO_GATES = { "check-session-id-ssot": { rc: 1, lines: ["src/one.js:3: first gate"] }, "check-md-contracts": { rc: 1, lines: ["docs/x.md:9: last gate"] } };

function staged(name, files) {
  const dir = W.tree(name);
  for (const [rel, body] of Object.entries(files)) W.write(dir, rel, body);
  W.git(dir, ["add", "-A"]);
  return dir;
}
// One run shared by the cases that read it; a failure is thrown again in each of them.
let shared = null;
function mixed() {
  if (!shared) {
    try { shared = { value: W.fullReport(staged("mixed", MIXED), { gates: TWO_GATES }) }; } catch (error) { shared = { error }; }
  }
  if (shared.error) throw shared.error;
  return shared.value;
}
const clean = { "src/ok.js": "const a = 1;\n" };

caseBegin("violations-of-every-check-are-listed-in-one-run", "hooks/pre-commit.d/orchestrator.js");
test("violations of every check are listed in one run", () => {
  const { json } = mixed();
  for (const [check, needle] of [
    ["code-lang", "src/lang.js"], ["sh-exec-bit", "scripts/nobit.sh"], ["tests-frontmatter", "tests/hooks/feature-1-x.js"],
    ["comment-block-size", "src/one.js"], ["size-gate", "src/long.js"],
    [`${GATE}check-session-id-ssot`, "src/one.js:3"], [`${GATE}check-md-contracts`, "docs/x.md:9"],
  ]) {
    const rows = rowsOf(json, check);
    assert.ok(rows.some((r) => r.verdict !== "pass"), `${check}: no failing row`);
    assert.ok(textOf(rows).includes(needle), `${check}: ${needle} not listed`);
  }
});
caseEnd();

caseBegin("checks-declared-out-of-the-early-run-do-not-run", "hooks/pre-commit.d/orchestrator.js");
test("checks declared out of the early run do not run", () => {
  const { json } = mixed();
  for (const name of ["enforce-worktree", "env-file-block"]) assert.deepStrictEqual(rowsOf(json, name), [], name);
  assert.ok(rowsOf(json, "outbound-scan").length > 0, "the last check ran");
});
caseEnd();

caseBegin("every-gate-runs-to-the-end", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("every gate runs to the end", () => {
  const { json, calls } = mixed();
  const ran = calls.map((c) => c.name).filter((n) => n !== "prompt-extraction").sort();
  assert.deepStrictEqual(ran, GATES.map((g) => g[2]).sort());
  for (const [, , name] of GATES) {
    const row = json.checks.find((c) => c.name === `${GATE}${name}`);
    assert.ok(row, `${name} has no row`);
    assert.strictEqual(row.verdict !== "pass", Object.hasOwn(TWO_GATES, name), `${name}: ${row.verdict}`);
  }
});
caseEnd();

caseBegin("a-gate-that-cannot-answer-is-unconfirmed-not-a-violation", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("a gate that throws or returns an unexpected exit code is unconfirmed, and the rest still run", () => {
  for (const answer of [{ throw: "gate fell over" }, { rc: 7 }]) {
    const { json } = W.fullReport(staged("throw", clean), { gates: { "check-on-demand-rules": answer, "check-md-contracts": { rc: 1, lines: ["docs/x.md:9: last gate"] } } });
    const broken = json.checks.find((c) => c.name === `${GATE}check-on-demand-rules`);
    assert.ok(broken, "the broken gate has a row");
    assert.deepStrictEqual(broken.messages, [], "no violation is claimed");
    assert.ok(broken.unconfirmed.length > 0, "the reason is under unconfirmed");
    const last = json.checks.find((c) => c.name === `${GATE}check-md-contracts`);
    assert.ok(last && textOf([last]).includes("docs/x.md:9"), "a later gate still reports");
  }
});
caseEnd();

caseBegin("a-throwing-prompt-extraction-is-unconfirmed", "hooks/pre-commit.d/checks/prompt-extraction.js");
test("a throwing prompt-extraction checker is unconfirmed, and its violation is a violation", () => {
  const dir = staged("prompt", clean);
  const [broken] = rowsOf(W.fullReport(dir, { gates: { "prompt-extraction": { throw: "fell over" } } }).json, "prompt-extraction");
  assert.ok(broken && broken.unconfirmed.length > 0 && broken.messages.length === 0, JSON.stringify(broken));
  const [bad] = rowsOf(W.fullReport(dir, { gates: { "prompt-extraction": { rc: 1, lines: ["rules/x.md:4: bad"] } } }).json, "prompt-extraction");
  assert.ok(bad && textOf([bad]).includes("rules/x.md:4") && bad.unconfirmed.length === 0, JSON.stringify(bad));
});
caseEnd();

caseBegin("every-test-sub-gate-reports", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("every test sub-gate reports in one run", () => {
  const text = textOf(rowsOf(mixed().json, "tests-frontmatter"));
  assert.match(text, /MISSING_TESTS_HEADER: tests\/hooks\/feature-1-x\.js/);
  assert.match(text, /TEST_LANGUAGE_MISMATCH/);
  assert.ok(text.includes("tests/hooks/feature-2-y.sh"));
});
caseEnd();

caseBegin("size-gate-runs-after-a-failed-check", "hooks/pre-commit.d/checks/size-gate.js");
test("the size gate runs after a failed check", () => {
  assert.match(textOf(rowsOf(mixed().json, "size-gate")), /HARD\s+620\b.*src\/long\.js/);
});
caseEnd();

caseBegin("code-lang-lists-every-line-without-its-text", "hooks/pre-commit.d/checks/code-lang.js");
test("code-lang lists every line, without the text of the line", () => {
  const run = mixed();
  const text = textOf(rowsOf(run.json, "code-lang"));
  assert.deepStrictEqual(positions(text), many(LANG_LINES, (i) => `src/lang.js:${i}`).sort());
  assert.ok(!JSON.stringify(run.json).includes(cjk(1).slice(3, 6)), "the text of a line is in the result file");
});
caseEnd();

caseBegin("comment-blocks-of-one-file-are-all-listed", "hooks/lib/comment-block-review/report.js");
test("all over-limit blocks of one file are listed", () => {
  const text = textOf(rowsOf(mixed().json, "comment-block-size"));
  for (const range of ranges) assert.ok(text.includes(range), `${range} not listed`);
  assert.doesNotMatch(text, /and \d+ more/);
});
caseEnd();

caseBegin("comment-blocks-of-every-file-are-listed", "hooks/lib/comment-block-review/review.js");
test("the uncapped listing applies to every file", () => {
  const text = textOf(rowsOf(mixed().json, "comment-block-size"));
  for (const file of ["src/one.js", "src/two.js"]) assert.ok(text.includes(file), file);
  assert.strictEqual(text.split(ranges[BLOCKS - 1]).length - 1, 2);
});
caseEnd();

caseBegin("the-check-itself-stays-capped-at-commit-time", "hooks/pre-commit.d/checks/comment-block-size.js");
test("without the flag the check still shows five blocks and the count of the rest", () => {
  const r = W.main(staged("capped", { "src/one.js": comments("one") }));
  assert.strictEqual(r.status, 1);
  assert.ok(r.stdout.includes(ranges[4]) && !r.stdout.includes(ranges[5]), r.stdout);
  assert.match(r.stdout, /and 2 more/);
});
caseEnd();

caseBegin("the-command-line-review-stays-capped", "bin/review-comment-block-size.d/cli.js");
test("the command line review still shows five blocks by default", () => {
  const text = runCli(W, staged("cli", { "src/one.js": comments("one") }));
  assert.ok(text.includes(ranges[4]) && !text.includes(ranges[5]), text);
  assert.match(text, /and 2 more/);
});
caseEnd();

caseBegin("result-file-fields", "hooks/pre-commit.d/full-report.js");
test("the result file has the declared fields, and a clean run has no violation", () => {
  const passed = W.fullReport(staged("clean", clean));
  for (const json of [mixed().json, passed.json]) {
    assert.strictEqual(json.schema_version, 1);
    assert.strictEqual(json.complete, true);
    assert.match(json.set_hash, /^[0-9a-f]{64}$/);
    for (const row of json.checks) {
      assert.strictEqual(typeof row.name, "string");
      assert.strictEqual(typeof row.verdict, "string", row.name);
      assert.ok(Array.isArray(row.messages) && Array.isArray(row.unconfirmed), row.name);
    }
    assert.strictEqual(new Set(json.checks.map((c) => c.name)).size, json.checks.length, "one row per name");
  }
  assert.deepStrictEqual(passed.json.checks.filter((c) => c.verdict !== "pass" || c.unconfirmed.length > 0), []);
  assert.notStrictEqual(passed.json.set_hash, mixed().json.set_hash);
});
caseEnd();

caseBegin("messages-go-to-the-result-file-only", "hooks/pre-commit.d/main.js");
test("messages go to the result file only", () => {
  const run = mixed();
  for (const needle of ["src/lang.js", "src/one.js", "docs/x.md"]) assert.ok(!`${run.stdout}${run.stderr}`.includes(needle), needle);
});
caseEnd();

caseBegin("a-warning-that-needs-a-person-is-a-violation", "hooks/pre-commit.d/orchestrator.js");
test("a confirm-warn verdict is listed as a violation", () => {
  const { json } = W.fullReport(staged("warn", { "notes.txt": `a\n${WARN_TERM}\n` }));
  const rows = rowsOf(json, "outbound-scan");
  assert.ok(rows.some((r) => r.verdict !== "pass"), JSON.stringify(rows));
  assert.ok(textOf(rows).includes("notes.txt:2"));
});
caseEnd();

caseBegin("a-run-that-skips-the-rest-is-complete", "hooks/pre-commit.d/orchestrator.js");
test("with a non-GitHub origin the rest is skipped as at commit time, and the run is complete", () => {
  const dir = staged("skip-rest", { "src/lang.js": `${cjk(1)}\n`, "notes.txt": `${WARN_TERM}\n${HARD_TERM}\n`, "sub/.env": "A=1\n" });
  W.git(W.H, ["remote", "add", "origin", "https://git.example.com/o/r.git"]); // linked worktrees share it
  try {
    const { json } = W.fullReport(dir);
    assert.strictEqual(json.complete, true);
    assert.deepStrictEqual(json.checks.filter((c) => c.verdict !== "pass").map((c) => c.name), ["code-lang"]);
    assert.ok(textOf(rowsOf(json, "code-lang")).includes("src/lang.js:1"));
    for (const name of ["outbound-scan", "env-file-block"]) assert.strictEqual(textOf(rowsOf(json, name)), "", name);
  } finally {
    W.git(W.H, ["remote", "remove", "origin"]);
  }
});
caseEnd();

caseBegin("violations-found-before-an-interruption-survive", "hooks/pre-commit.d/full-report.js");
test("violations found before an interruption survive in the result file", async () => {
  const dir = staged("killed", { "src/lang.js": lang });
  const file = path.join(W.tmp("killed-report"), "result.json");
  const env = W.envFor({ gates: { "check-plans-artifacts": { hang: true } } });
  const child = spawn(process.execPath, [path.join(W.H, "hooks", "pre-commit.d", "main.js"), "--full-report", file], { cwd: dir, env, stdio: "ignore", windowsHide: true });
  const closed = new Promise((resolve) => child.on("close", resolve));
  const until = Date.now() + 20000;
  const hung = () => W.callsOf(env).some((c) => c.name === "check-plans-artifacts");
  while (child.exitCode === null && !hung() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  child.kill("SIGKILL");
  await closed;
  assert.ok(fs.existsSync(file), "no result file was written before the hang");
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.strictEqual(json.complete, false);
  assert.ok(textOf(rowsOf(json, "code-lang")).includes(`src/lang.js:${LANG_LINES}`));
});
caseEnd();

caseBegin("no-argument-stops-at-the-first-violation", "hooks/pre-commit.d/main.js");
test("without the flag the run stops at the first violation with today's output", () => {
  const r = W.main(staged("plain", MIXED), [], { gates: TWO_GATES });
  assert.strictEqual(r.status, 1);
  const body = many(10, (i) => `  src/lang.js:${i}: ${cjk(i)}`);
  const linesOf = (s) => s.replace(/\r/g, "").trimEnd().split("\n");
  assert.deepStrictEqual(linesOf(r.stderr),
    ["enforce-worktree", "settings-effort-unstage", "worktree-gitlink-unstage", "code-lang"].map((n) => `pre-commit-section: ${n}`));
  assert.deepStrictEqual(linesOf(r.stdout), [
    ...body, "", "Commit blocked: CODE_LANG policy violation in staged files.",
    "Fix the issues above, or add 'lang-check: ignore' anywhere in the file to bypass.",
  ]);
  assert.deepStrictEqual(r.calls, []);
});
caseEnd();

caseBegin("no-argument-stops-at-the-first-gate", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("without the flag the gates stop at the first violation with today's output", () => {
  const r = W.main(staged("plain-gate", clean), [], { gates: TWO_GATES });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /^src\/one\.js:3: first gate\n+Commit blocked: .*\(checker rc=1\)\.\nSee /);
  assert.ok(!r.calls.some((c) => c.name === "check-md-contracts"), "a later gate ran");
});
caseEnd();

caseBegin("an-environment-variable-never-turns-the-mode-on", "hooks/pre-commit.d/main.js");
test("an environment variable alone never turns the full mode on", () => {
  const dir = staged("env", MIXED);
  const file = path.join(W.tmp("env-report"), "result.json");
  const plain = W.main(dir);
  const names = ["FULL_REPORT", "FULL_REPORT_PATH", "PRE_COMMIT_FULL_REPORT", "PRECOMMIT_FULL_REPORT", "EARLY_PRECOMMIT", "EARLY_PRECOMMIT_REPORT"];
  const r = W.main(dir, [], { env: Object.fromEntries(names.map((n) => [n, file])) });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [plain.status, plain.stdout, plain.stderr]);
  assert.ok(!fs.existsSync(file));
});
caseEnd();

require("./feature-3085-full-report/gate-note-cases").use(W);

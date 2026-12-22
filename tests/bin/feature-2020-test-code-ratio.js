"use strict";
// Tests: bin/lib/qcd-kpi/sources/test-code-ratio.js, bin/lib/qcd-kpi/sources/registry.js
// Tags: TL1, TL2, scope:issue-specific, qcd-kpi, issue-2020, sources, gh-stub, test-code-ratio
// Protects the QCD-KPI set v2 test-code-ratio source: the gh-pr-test-code-ratio source is the median, over PRs merged
// in the window, of test lines added / code lines added. A test line is an addition to a file isTestFilePath
// accepts; a code line, to a non-test file with a code extension (CODE_FILE_EXTENSIONS, default js;sh;py), so a
// prompt .md counts as neither. A PR with no code line added is not counted; no counted PR -> {empty}; a gh
// failure -> {unmeasured}. Reached through the registry ({measure(ctx)}), ctx {now, window, formula, env, gh}.
// TL3 gap: live `gh pr list --json files` (its 100-file cap per PR) is not exercised — a stub stands in.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate();
const savedExt = process.env.CODE_FILE_EXTENSIONS;
delete process.env.CODE_FILE_EXTENSIONS;
after(() => {
  if (savedExt !== undefined) process.env.CODE_FILE_EXTENSIONS = savedExt;
  restore();
});

const NOW = new Date("2026-12-20T03:00:00Z");
const D = 86400000;
const ago = (days) => new Date(NOW.getTime() - days * D).toISOString();
const file = (p, additions) => ({ path: p, additions, deletions: 0 });
const pr = (number, files, mergedDaysAgo = 1) => ({ number, mergedAt: ago(mergedDaysAgo), files });
const codeOnly = (n) => pr(n, [file("bin/lib/x.js", 200)]);
const half = (n) => pr(n, [file("tests/bin/x.js", 50), file("bin/lib/y.js", 100)]);
const triple = (n) => pr(n, [file("tests/bin/z.sh", 300), file("bin/z.py", 100)]);

// gh(prs | {fail}) -> a ctx.gh stub answering `gh pr list` with prs; anything else is unexpected.
function gh(prs, seen) {
  return (args) => {
    if (seen) seen.push(args);
    if (prs && prs.fail) throw new Error("gh: HTTP 502");
    if (args[0] === "pr" && args[1] === "list") return JSON.stringify(prs);
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
}
const source = () => F.load("bin/lib/qcd-kpi/sources/registry.js")["gh-pr-test-code-ratio"];
const measure = (prs, seen) => source().measure({ now: NOW, window: { days: 30 }, formula: { kind: "median" }, gh: gh(prs, seen) });

caseBegin("registry-has-test-code-ratio", "bin/lib/qcd-kpi/sources/registry.js");
test("2020: gh-pr-test-code-ratio is a registry entry with a measure function", () => {
  const src = source();
  assert.ok(src && typeof src.measure === "function", `entry ${JSON.stringify(src)}`);
});
caseEnd();

caseBegin("ratio-per-merged-pr", "bin/lib/qcd-kpi/sources/test-code-ratio.js");
test("2020: the value is the median of test/code added lines over the counted PRs", async () => {
  assert.strictEqual((await measure([codeOnly(1), half(2), triple(3)])).value, 0.5);
});
test("2020: over an even count of PRs with distinct ratios the median is the mean of the two middle values", async () => {
  const even = pr(4, [file("tests/bin/e.js", 100), file("bin/lib/e.js", 100)]);
  assert.strictEqual((await measure([triple(1), codeOnly(2), even, half(3)])).value, 0.75);
});
test("2020: a single counted PR's ratio is the value", async () => {
  assert.strictEqual((await measure([triple(1)])).value, 3);
});
test("2020: a code-only PR counts as ratio 0", async () => {
  assert.strictEqual((await measure([codeOnly(1)])).value, 0);
});
test("2020: a test-only PR (no code line added) is not counted", async () => {
  assert.strictEqual((await measure([codeOnly(1), half(2), triple(3), pr(4, [file("tests/bin/only.js", 30)])])).value, 0.5);
});
test("2020: a .md file counts as neither test nor code", async () => {
  assert.strictEqual((await measure([pr(1, [file("tests/bin/x.js", 50), file("bin/lib/y.js", 100), file("skills/a/SKILL.md", 900)])])).value, 0.5);
  assert.strictEqual(typeof (await measure([pr(1, [file("tests/bin/x.js", 50), file("docs/a.md", 900)])])).empty, "string");
});
test("2020: a PR merged before the window is not counted", async () => {
  assert.strictEqual((await measure([codeOnly(1), half(2), triple(3), pr(4, [file("tests/bin/x.js", 1000), file("bin/x.js", 10)], 40)])).value, 0.5);
});
test("2020: counterpart — a PR merged 29 days ago, inside the 30-day window, is counted", async () => {
  assert.strictEqual((await measure([codeOnly(1), pr(2, [file("tests/bin/x.js", 1000), file("bin/x.js", 10)], 29)])).value, 50);
});
test("2020: the source asks gh for merged PRs with their files", async () => {
  const seen = [];
  await measure([half(1)], seen);
  const list = seen.find((a) => a[0] === "pr" && a[1] === "list");
  assert.ok(list && list.includes("merged") && list[list.indexOf("--json") + 1].split(",").includes("files"), JSON.stringify(seen));
});
caseEnd();

caseBegin("code-extensions-from-ctx-env", "bin/lib/qcd-kpi/sources/test-code-ratio.js");
const mixed = pr(1, [file("tests/bin/x.js", 50), file("lib/y.ts", 100), file("lib/y.js", 900)]);
test("2020: CODE_FILE_EXTENSIONS in ctx.env decides which additions are code lines", async () => {
  const r = await source().measure({ now: NOW, window: { days: 30 }, formula: { kind: "median" }, env: { CODE_FILE_EXTENSIONS: "ts" }, gh: gh([mixed]) });
  assert.strictEqual(r.value, 0.5);
});
test("2020: CODE_FILE_EXTENSIONS set only in .env reaches the source through `qcd-kpi measure`", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-ratio-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const state = path.join(tmp, "agents-state");
  fs.mkdirSync(state);
  fs.writeFileSync(path.join(tmp, ".env"), "CODE_FILE_EXTENSIONS=ts\n");
  const registry = path.join(tmp, "registry.js");
  const real = path.join(F.ROOT, "bin", "lib", "qcd-kpi", "sources", "registry.js");
  fs.writeFileSync(registry, [
    `const src = require(${JSON.stringify(real)})["gh-pr-test-code-ratio"];`,
    `const gh = () => ${JSON.stringify(JSON.stringify([mixed]))};`,
    `module.exports = { "gh-pr-test-code-ratio": { measure: (ctx) => src.measure(Object.assign({}, ctx, { gh })) } };`,
  ].join("\n"));
  const set = path.join(tmp, "set.json");
  F.writeJson(set, F.set(1, [F.row("C3", { source: "gh-pr-test-code-ratio", window: { days: 30 }, formula: { kind: "median" }, warn: [], hard: [] })]));
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: state, AGENTS_MAIN_ROOT: tmp, CLAUDE_TRANSCRIPT_BASE_DIR: tmp });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [F.CLI, "measure", "--now", NOW.toISOString(), "--set", set, "--source-registry", registry], { cwd: tmp, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const row = F.readLines(F.ledgerPathIn(path.join(state, "logs"))).pop();
  assert.deepStrictEqual([row.status, row.value], ["measured", 0.5], JSON.stringify(row));
});
caseEnd();

caseBegin("empty-and-failure", "bin/lib/qcd-kpi/sources/test-code-ratio.js");
test("2020: no merged PR in the window -> {empty: reason}", async () => {
  const r = await measure([]);
  assert.ok(typeof r.empty === "string" && r.empty !== "" && r.value === undefined, JSON.stringify(r));
});
test("2020: only PRs with no code line -> {empty: reason}", async () => {
  const r = await measure([pr(1, [file("tests/bin/only.js", 30)]), pr(2, [file("README.md", 5)])]);
  assert.ok(typeof r.empty === "string" && r.empty !== "", JSON.stringify(r));
});
test("2020: a gh failure -> {unmeasured: reason}", async () => {
  const r = await measure({ fail: true });
  assert.ok(typeof r.unmeasured === "string" && r.unmeasured !== "", JSON.stringify(r));
});
caseEnd();

"use strict";
// Tests: bin/lib/review-groups/fallback-plan.js, bin/lib/review-groups/prior-groups.js, bin/lib/review-groups/prompt.js, bin/lib/codex-review-loop/fallback-input.sh
// Tags: TL2, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, security-code, test-lang-exception:e2e, pwsh-not-required
// #3373: --fallback-brief hands the reviewer subagents one input per file group, with the group limit of codex.
// TL3 gap: no real test-reviewer or security-scanner subagent reads the inputs.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { ROOT, TMP, Run, values, body } = require("./feature-3373-fallback/fixture");

const THREE = { "tests/a.sh": body("alpha"), "tests/b.sh": body("beta"), "tests/c.sh": body("gamma") };
const WORDS = ["alpha", "beta", "gamma"];
const small = {};
const holders = (groups, needle) => groups.filter((g) => g.text.includes(needle)).length;
const ok = (r) => assert.strictEqual(r.rc, 0, `the brief exits ${r.rc}: ${r.err}`);

caseBegin("one-small-file-is-one-group", "bin/lib/review-groups/fallback-plan.js");
for (const format of ["security-code", "test-review"]) {
  test(`${format}: one small file is one group with an input, a report path and a next step`, () => {
    const fx = small[format] = new Run(format, { "tests/a.sh": body("alpha") });
    const r = fx.brief();
    ok(r);
    assert.deepStrictEqual(fx.groups.map((g) => g.id), ["1"]);
    assert.ok(fx.groups[0].text.includes("tests/a.sh"), "the input names the file");
    assert.ok(path.resolve(fx.groups[0].report).startsWith(path.resolve(fx.plans)), "the report belongs under the plans dir");
    assert.ok(fs.existsSync(fx.run), "FALLBACK_RUN names a file");
    assert.deepStrictEqual(values(r.out, "FALLBACK_ROUND"), ["1"]);
    assert.match(r.next || "", /settle-fallback-review/);
  });
}
caseEnd();

caseBegin("every-file-goes-to-exactly-one-group", "bin/lib/review-groups/fallback-plan.js");
test("security-code: three files over the limit are three groups, each diff shown once, all files listed in each", () => {
  const fx = new Run("security-code", THREE);
  ok(fx.brief());
  assert.strictEqual(fx.groups.length, 3);
  for (const word of WORDS) assert.strictEqual(holders(fx.groups, `echo ${word} 1`), 1, `${word} is shown once`);
  for (const g of fx.groups) for (const name of Object.keys(THREE)) assert.ok(g.text.includes(name), `group ${g.id} lists ${name}`);
});
test("test-review: three tests over the limit are three groups, each with its own input and report path", () => {
  const fx = new Run("test-review", THREE);
  ok(fx.brief());
  assert.strictEqual(fx.groups.length, 3);
  assert.strictEqual(new Set(fx.groups.map((g) => g.input)).size, 3, "each group has its own input");
  assert.strictEqual(new Set(fx.groups.map((g) => g.report)).size, 3, "each group has its own report path");
});
test("the codex limit decides the number of groups", () => {
  const fx = new Run("security-code", THREE, { env: { CODEX_REVIEW_MAX_DIFF_LINES: "5000" } });
  ok(fx.brief());
  assert.strictEqual(fx.groups.length, 1);
});
caseEnd();

caseBegin("a-change-with-no-file-to-show-is-one-empty-group", "bin/lib/review-groups/fallback-plan.js");
test("test-review: a change that only deletes a test is one group that names the deleted test", () => {
  const fx = new Run("test-review", {}, { base: { "tests/old.sh": body("old") }, deleted: ["tests/old.sh"] });
  ok(fx.brief());
  assert.strictEqual(fx.groups.length, 1);
  assert.ok(fx.groups[0].text.includes("tests/old.sh"));
});
for (const format of ["security-code", "test-review"]) {
  test(`${format}: a change of only oversize files is one group that shows no content`, () => {
    const fx = new Run(format, { "tests/big.sh": body("big", 60) });
    ok(fx.brief());
    assert.strictEqual(fx.groups.length, 1);
    assert.ok(fx.groups[0].text.trim().length > 0, "the input is not empty");
    assert.ok(!fx.groups[0].text.includes("echo big 30"), "the oversize content is not shown");
  });
}
caseEnd();

// A copy of the checkout whose planner loses the last file: the file list names it, no group holds it.
function rootWithBrokenPlanner() {
  const root = path.join(TMP, "broken-root");
  for (const d of ["bin", "hooks", "skills", "agents", "rules"]) fs.cpSync(path.join(ROOT, d), path.join(root, d), { recursive: true });
  const dir = path.join(root, "bin/lib/review-groups");
  fs.renameSync(path.join(dir, "plan.js"), path.join(dir, "plan-real.js"));
  fs.writeFileSync(path.join(dir, "plan.js"), `"use strict";
const fs = require("node:fs");
const r = require("node:child_process").spawnSync(process.execPath, [require("node:path").join(__dirname, "plan-real.js"), ...process.argv.slice(2)], { stdio: "inherit" });
if (r.status !== 0) process.exit(r.status);
const out = process.argv[process.argv.indexOf("--out") + 1];
const m = JSON.parse(fs.readFileSync(out, "utf8"));
const lost = m.files[m.files.length - 1].path;
for (const g of m.groups) g.files = g.files.filter((f) => (f.path || f) !== lost);
fs.writeFileSync(out, JSON.stringify(m));
`);
  return root;
}
caseBegin("a-plan-that-loses-a-file-is-refused", "bin/lib/codex-review-loop/fallback-input.sh");
test("no group is handed out when a file is in no group", () => {
  const fx = new Run("security-code", THREE, { root: rootWithBrokenPlanner() });
  const r = fx.brief();
  assert.strictEqual(r.rc, 4, r.out);
  assert.deepStrictEqual(fx.groups, []);
});
caseEnd();

const ROWS = [
  "C1|HIGH|open|1|1|0a1b2c3d|a1a1a1a1|review-plan-codex|review-plan-codex|-|tests/b.sh never fails",
  "C2|LOW|open|1|1|0a1b2c3e|a1a1a1a2|review-plan-codex|review-plan-codex|-|no file is named here",
  "C3|MEDIUM|open|1|1|0a1b2c3f|a1a1a1a3|review-plan-codex|review-plan-codex|-|tests/c.sh repeats tests/a.sh",
];
const MANIFEST = {
  format: "security-code",
  groups: ["tests/a.sh", "tests/b.sh", "tests/c.sh"].map((p, i) => ({ id: i + 1, files: [p], lines: 10 })),
  files: ["tests/a.sh", "tests/b.sh", "tests/c.sh"].map((p, i) => ({ path: p, group: i + 1, lines: 10, chunk_file: `${i}.txt` })),
  plan_files: [],
};
caseBegin("the-shared-assignment-of-earlier-concerns-is-the-one-of-the-codex-prompt", "bin/lib/review-groups/prior-groups.js");
test("prior-groups gives the lines the codex prompt prints, for every group", () => {
  const { confirmingGroup, priorLines } = require("../../bin/lib/review-groups/prior-groups");
  assert.deepStrictEqual(ROWS.map((row) => confirmingGroup(row, MANIFEST.files)), [2, 1, 3]);
  const manifest = path.join(TMP, "manifest.json");
  const prior = path.join(TMP, "prior.txt");
  fs.writeFileSync(manifest, JSON.stringify(MANIFEST));
  fs.writeFileSync(prior, ROWS.join("\n"));
  for (const id of [1, 2, 3]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "bin/lib/review-groups/prompt.js"), "--manifest", manifest, "--group", String(id), "--prior", prior], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stderr);
    const lines = priorLines(ROWS.join("\n"), MANIFEST.files, id).filter(Boolean);
    assert.strictEqual(lines.length, 4);
    assert.ok(r.stdout.includes(lines.join("\n")), `group ${id} matches the codex prompt`);
  }
});
caseEnd();

caseBegin("the-codex-prompt-names-the-group-of-each-earlier-concern", "bin/lib/review-groups/prompt.js");
test("the codex prompt keeps its assignment lines", () => {
  const manifest = path.join(TMP, "manifest-codex.json");
  const prior = path.join(TMP, "prior-codex.txt");
  fs.writeFileSync(manifest, JSON.stringify(MANIFEST));
  fs.writeFileSync(prior, ROWS.join("\n"));
  const r = spawnSync(process.execPath, [path.join(ROOT, "bin/lib/review-groups/prompt.js"), "--manifest", manifest, "--group", "2", "--prior", prior], { encoding: "utf8" });
  assert.deepStrictEqual(r.stdout.split("\n").filter((l) => /^- C\d+: /.test(l)), ["- C1: group 2 (this group)", "- C2: group 1", "- C3: group 3"]);
});
caseEnd();

caseBegin("a-test-review-group-is-asked-only-for-its-own-concerns", "bin/lib/codex-review-loop/fallback-input.sh");
test("round 2: each earlier concern is in one group input, not in the brief; a Dropped test is marked for its first review", () => {
  const fx = new Run("test-review", THREE);
  fx.seedRound1({ concerns: [["HIGH", "tests/a.sh never fails"], ["LOW", "tests/b.sh has an unclear name"]], dropped: ["tests/c.sh"] });
  const r = fx.brief();
  ok(r);
  assert.deepStrictEqual(values(r.out, "FALLBACK_ROUND"), ["2"]);
  for (const id of ["C1", "C2"]) assert.strictEqual(fx.groups.filter((g) => new RegExp(`\\b${id}\\b`).test(g.text)).length, 1, `${id} is asked of one group`);
  assert.ok(!/never fails|unclear name/.test(r.out), "the brief prints no earlier concern");
  const first = fx.groups.filter((g) => g.text.includes("## First review in this round"));
  assert.strictEqual(first.length, 1, "one group holds the Dropped test");
  assert.ok(first[0].text.split("## First review in this round")[1].includes("tests/c.sh"));
});
caseEnd();

caseBegin("a-second-brief-is-a-new-run", "bin/lib/review-groups/fallback-plan.js");
test("the report paths of a second brief differ from the first and the round stays", () => {
  const fx = small["security-code"];
  assert.ok(fx, "the first case built the repo");
  const before = fx.groups.map((g) => g.report);
  assert.strictEqual(before.length, 1);
  const again = fx.brief();
  assert.notDeepStrictEqual(fx.groups.map((g) => g.report), before);
  assert.deepStrictEqual(values(again.out, "FALLBACK_ROUND"), ["1"]);
});
caseEnd();

caseBegin("an-ungrouped-brief-stays-as-it-is", "bin/lib/codex-review-loop/fallback-input.sh");
const noGroup = (r) => assert.deepStrictEqual([values(r.out, "FALLBACK_GROUP"), values(r.out, "FALLBACK_RUN")], [[], []]);
test("detail-plan: the round, no group and no run", () => {
  const fx = new Run("detail-plan", { "tests/a.sh": body("alpha") });
  const draft = path.join(fx.plans, "draft.md");
  fs.writeFileSync(draft, "# Draft\n\nthe plan\n");
  const r = fx.brief("--draft-file", draft);
  ok(r);
  assert.deepStrictEqual(values(r.out, "FALLBACK_ROUND"), ["1"]);
  noGroup(r);
});
test("test-review without a repo root: the draft is the one input", () => {
  const fx = new Run("test-review", { "tests/a.sh": body("alpha") });
  const draft = path.join(fx.plans, "draft.md");
  fs.writeFileSync(draft, "# Test review\n\ntests/a.sh\n");
  const r = fx.exec("bash", [path.join(ROOT, "bin/run-codex-review-loop"), "--format", "test-review", "--session-id", fx.sid, "--plans-dir", fx.plans, "--cap", "3", "--accepted-tradeoffs", path.join(fx.plans, "tradeoffs.md"), "--draft-file", draft, "--fallback-brief"]);
  ok(r);
  assert.deepStrictEqual(values(r.out, "FALLBACK_INPUT").map((f) => fs.readFileSync(f, "utf8")), ["# Test review\n\ntests/a.sh\n"]);
  noGroup(r);
});
caseEnd();

"use strict";
// Tests: skills/migrate-tests/scripts/detect.js
// Tags: TL2, skills, migrate, repo-settings, table-driven, scope:issue-specific
// #2960 (the contract) — detect(root) puts the candidate with the fewest uncovered test files first; on a tie by-*
// goes before flat. Uncovered under by-*: a direct file, or a deeper one with no covered entrypoint "x.<ext>" beside its
// dir "x"; under flat: every file in a category dir. A mixed layout is offered all three candidates. An entrypoint is a
// file the runner launches. A dir tests/x with an entrypoint tests/x.<ext> is a suite part: a supportDir, never a category.
// TL3 gap (what this test does NOT catch):
// - whether the MTS-2 confirmation lets the user compare the uncovered files of each candidate
// - a real repository with a mixed or deep tests/ layout; here every layout is a fixture tree
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
after(() => restore());

const CHECKOUT = path.resolve(__dirname, "..", "..");
const DETECT = path.join(CHECKOUT, "skills", "migrate-tests", "scripts", "detect.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "mtl2960-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function tree(name, files) {
  const d = path.join(TMP, name);
  for (const [rel, body] of Object.entries(files)) {
    const f = path.join(d, ...rel.split("/"));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  }
  return d;
}
const byDir = (cats) => [...cats].sort((a, b) => a.dir.localeCompare(b.dir));
const { validateTests } = require(path.join(CHECKOUT, "hooks", "lib", "repo-settings", "validate.js"));

const TYPE_FIRST = ["by-type", "by-target"];
const TARGET_FIRST = ["by-target", "by-type"];

// want: the uncovered files of the first candidate. A row with `candidates` pins the whole proposal:
// `other` is what the opposite kind (flat vs by-*) leaves uncovered; categories / supportDirs default to [].
const LAYOUTS = [
  { name: "LY-flat", files: { "tests/a.test.js": "" }, want: [], candidates: ["flat"] },
  { name: "LY-by-target", files: { "hooks/h.js": "", "bin/b.sh": "", "tests/hooks/h.test.js": "", "tests/bin/b.sh": "" }, want: [],
    candidates: TARGET_FIRST, categories: ["bin", "hooks"] },
  { name: "LY-by-type", files: { "tests/unit/a.sh": "", "tests/e2e/b.sh": "" }, want: [],
    candidates: TYPE_FIRST, categories: ["e2e", "unit"] },
  // A tie: one file uncovered either way.
  { name: "LY-mixed", files: { "tests/a.test.js": "", "tests/hooks/b.test.js": "" }, want: [["tests/a.test.js", "flat"]],
    candidates: [...TYPE_FIRST, "flat"], other: [["tests/hooks/b.test.js", "suite-subfile"]], categories: ["hooks"] },
  { name: "LY-deep-no-entry", files: { "tests/hooks/x/y.test.js": "" }, want: [["tests/hooks/x/y.test.js", "suite-subfile"]] },
  { name: "LY-deep-with-entry", files: { "tests/hooks/x.sh": "", "tests/hooks/x/y.sh": "" }, want: [] },
  { name: "LY-deep-doc-only", files: { "tests/hooks/x.md": "", "tests/hooks/x/y.sh": "" }, want: [["tests/hooks/x/y.sh", "suite-subfile"]] },
  { name: "LY-deep-near-miss", files: { "tests/hooks/xy.sh": "", "tests/x.sh": "", "tests/hooks/x/y.sh": "" },
    want: [["tests/hooks/x/y.sh", "suite-subfile"], ["tests/x.sh", "flat"]] },
  { name: "LY-runner-support", files: { "tests/run-all.sh": "", "tests/lib/harness.sh": "", "tests/fixtures/f.sh": "", "tests/hooks/a.sh": "" }, want: [],
    candidates: TYPE_FIRST, categories: ["hooks"], supportDirs: ["fixtures", "lib"] },
  { name: "LY-sorted", files: { "tests/z.sh": "", "tests/bin/q/r.sh": "", "tests/a.sh": "", "tests/bin/p.sh": "", "tests/bin/s.sh": "", "tests/bin/t.sh": "" },
    want: [["tests/a.sh", "flat"], ["tests/bin/q/r.sh", "suite-subfile"], ["tests/z.sh", "flat"]] },
  // The dotfiles shape; the suite dirs sort on both sides of lib.
  { name: "LY-suite-parts-only",
    files: { "tests/a.sh": "", "tests/b.sh": "", "tests/c.Tests.ps1": "", "tests/zeta.js": "", "tests/zeta/part.sh": "",
      "tests/env.sh": "", "tests/env/one.sh": "", "tests/env/deep/two.sh": "", "tests/lib/helper.sh": "" },
    want: [], candidates: ["flat"], supportDirs: ["env", "lib", "zeta"] },
  { name: "LY-mostly-direct", files: { "tests/c.sh": "", "tests/a.sh": "", "tests/b.sh": "", "tests/unit/d.sh": "" },
    want: [["tests/unit/d.sh", "suite-subfile"]], candidates: ["flat", ...TYPE_FIRST],
    other: [["tests/a.sh", "flat"], ["tests/b.sh", "flat"], ["tests/c.sh", "flat"]], categories: ["unit"] },
  { name: "LY-mostly-in-dirs", files: { "tests/a.sh": "", "tests/unit/d.sh": "", "tests/unit/c.sh": "", "tests/e2e/b.sh": "" },
    want: [["tests/a.sh", "flat"]], candidates: [...TYPE_FIRST, "flat"],
    other: [["tests/e2e/b.sh", "suite-subfile"], ["tests/unit/c.sh", "suite-subfile"], ["tests/unit/d.sh", "suite-subfile"]],
    categories: ["e2e", "unit"] },
  // tests/suite names no source dir, which must not push by-target back.
  { name: "LY-suite-beside-category",
    files: { "hooks/h.js": "", "tests/suite.sh": "", "tests/suite/part.sh": "", "tests/hooks/a.sh": "", "tests/hooks/b.sh": "" },
    want: [["tests/suite.sh", "flat"]], candidates: [...TARGET_FIRST, "flat"],
    other: [["tests/hooks/a.sh", "suite-subfile"], ["tests/hooks/b.sh", "suite-subfile"]], categories: ["hooks"], supportDirs: ["suite"] },
  // flat runs only files directly under tests/, so the entrypoint tests/hooks/x.sh covers nothing there.
  { name: "LY-entry-inside-category",
    files: { "tests/a.sh": "", "tests/b.sh": "", "tests/hooks/x.sh": "", "tests/hooks/x/y.sh": "", "tests/hooks/x/z.sh": "" },
    want: [["tests/a.sh", "flat"], ["tests/b.sh", "flat"]], candidates: [...TYPE_FIRST, "flat"],
    other: [["tests/hooks/x.sh", "suite-subfile"], ["tests/hooks/x/y.sh", "suite-subfile"], ["tests/hooks/x/z.sh", "suite-subfile"]],
    categories: ["hooks"] },
  { name: "LY-suite-doc-only", files: { "tests/x.md": "", "tests/x/y.sh": "" }, want: [], candidates: TYPE_FIRST, categories: ["x"] },
  { name: "LY-suite-near-miss", files: { "tests/xy.sh": "", "tests/x/y.sh": "" }, want: [["tests/xy.sh", "flat"]],
    candidates: [...TYPE_FIRST, "flat"], other: [["tests/x/y.sh", "suite-subfile"]], categories: ["x"] },
  // The deep file is unplaced under by-* too; a ranking that counts only the direct files sees a tie.
  { name: "LY-deep-no-entry-ranked", files: { "tests/a.sh": "", "tests/unit/x/y.sh": "" },
    want: [["tests/unit/x/y.sh", "suite-subfile"]], candidates: ["flat", ...TYPE_FIRST],
    other: [["tests/a.sh", "flat"], ["tests/unit/x/y.sh", "suite-subfile"]], categories: ["unit"] },
  // Only a file directly under tests/ is the entrypoint of tests/x.
  { name: "LY-same-name-in-other-dir", files: { "tests/other/x.sh": "", "tests/x/y.sh": "" }, want: [],
    candidates: TYPE_FIRST, categories: ["other", "x"] },
  // The suite tests/hooks shares its name with the source dir hooks/; the remaining category unit names none.
  { name: "LY-suite-named-like-source",
    files: { "hooks/impl.js": "", "tests/hooks.sh": "", "tests/hooks/helper.sh": "", "tests/unit/a.sh": "" },
    want: [["tests/hooks.sh", "flat"]], candidates: [...TYPE_FIRST, "flat"],
    other: [["tests/unit/a.sh", "suite-subfile"]], categories: ["unit"], supportDirs: ["hooks"] },
  // Suite parts are placed under flat: counting them would put by-* first.
  { name: "LY-suite-parts-not-ranked",
    files: { "tests/a.sh": "", "tests/suite.sh": "", "tests/suite/p.sh": "", "tests/suite/q.sh": "", "tests/unit/b.sh": "" },
    want: [["tests/unit/b.sh", "suite-subfile"]], candidates: ["flat", ...TYPE_FIRST],
    other: [["tests/a.sh", "flat"], ["tests/suite.sh", "flat"]], categories: ["unit"], supportDirs: ["suite"] },
  // The runner is no test: counting it as a direct one would break the tie in favour of flat.
  { name: "LY-runner-not-ranked", files: { "tests/run-all.sh": "", "tests/a.sh": "", "tests/unit/b.sh": "" },
    want: [["tests/a.sh", "flat"]], candidates: [...TYPE_FIRST, "flat"],
    other: [["tests/unit/b.sh", "suite-subfile"]], categories: ["unit"] },
  // The runner launches *.Tests.ps1 only, so the helper api.ps1 makes no suite of api/.
  { name: "LY-helper-is-no-entrypoint", files: { "tests/api.ps1": "", "tests/api/login.Tests.ps1": "" },
    want: [["tests/api.ps1", "flat"]], candidates: [...TYPE_FIRST, "flat"],
    other: [["tests/api/login.Tests.ps1", "suite-subfile"]], categories: ["api"] },
  { name: "LY-pester-entrypoint", files: { "tests/api.Tests.ps1": "", "tests/api/login.ps1": "" }, want: [],
    candidates: ["flat"], supportDirs: ["api"] },
  { name: "LY-deep-helper-is-no-entrypoint", files: { "tests/unit/api.ps1": "", "tests/unit/api/login.Tests.ps1": "" },
    want: [["tests/unit/api/login.Tests.ps1", "suite-subfile"]], candidates: TYPE_FIRST, categories: ["unit"] },
  // login.sh has no entrypoint of its own, so it places nothing below it.
  { name: "LY-entry-chain-broken", files: { "tests/smoke.sh": "", "tests/unit/auth/login.sh": "", "tests/unit/auth/login/cases.sh": "" },
    want: [["tests/unit/auth/login.sh", "suite-subfile"], ["tests/unit/auth/login/cases.sh", "suite-subfile"]],
    candidates: ["flat", ...TYPE_FIRST],
    other: [["tests/smoke.sh", "flat"], ["tests/unit/auth/login.sh", "suite-subfile"], ["tests/unit/auth/login/cases.sh", "suite-subfile"]],
    categories: ["unit"] },
  { name: "LY-entry-chain-complete",
    files: { "tests/smoke.sh": "", "tests/unit/auth.sh": "", "tests/unit/auth/login.sh": "", "tests/unit/auth/login/cases.sh": "" },
    want: [["tests/smoke.sh", "flat"]], candidates: [...TYPE_FIRST, "flat"],
    other: [["tests/unit/auth.sh", "suite-subfile"], ["tests/unit/auth/login.sh", "suite-subfile"], ["tests/unit/auth/login/cases.sh", "suite-subfile"]],
    categories: ["unit"] },
];
const asUncovered = (pairs) => pairs.map(([p, placement]) => ({ path: p, placement }));

caseBegin("MTD-uncovered-tests", "skills/migrate-tests/scripts/detect.js");
test("MTD-uncovered-tests: uncoveredTests holds {path, placement} per unplaced test file, sorted by path; [] when none", () => {
  for (const { name, files, want } of LAYOUTS) {
    const root = tree(`layout-${name}`, files);
    const r = require(DETECT).detect(root);
    const expected = asUncovered(want);
    assert.deepEqual(r.uncoveredTests, expected, `${name}: uncoveredTests`);
    assert.deepEqual(require(DETECT).detect(root).uncoveredTests, expected, `${name}: a second detect answers the same`);
  }
});
caseEnd();

caseBegin("MTD-uncovered-tests-section", "skills/migrate-tests/scripts/detect.js");
test("MTD-uncovered-tests-section: candidates go from fewest uncovered files, by-* before flat on a tie; flat is offered beside by-* only with direct tests; suite parts are supportDirs in every section", async (t) => {
  for (const { name, files, candidates, categories = [], supportDirs = [] } of LAYOUTS.filter((l) => l.candidates)) {
    await t.test(name, () => {
      const r = require(DETECT).detect(tree(`section-${name}`, files));
      assert.deepEqual(r.candidates, candidates, "candidates");
      assert.deepEqual(Object.keys(r.sections).sort(), [...candidates].sort(), "one section per candidate");
      const wantCategories = {
        flat: undefined,
        "by-type": categories.map((dir) => ({ dir })),
        "by-target": categories.map((dir) => ({ dir, covers: [dir] })),
      };
      for (const c of candidates) {
        const s = r.sections[c];
        assert.equal(s.categorization, c, `${c}: categorization`);
        assert.deepEqual(s.categories && byDir(s.categories), wantCategories[c], `${c}: categories`);
        assert.deepEqual(s.supportDirs, supportDirs, `${c}: supportDirs`);
        const v = validateTests(s);
        assert.equal(v.state, "ok", `${c}: validateTests ${JSON.stringify(v.errors)}`);
      }
      const first = r.sections[candidates[0]];
      for (const k of ["dir", "categorization", "categories", "supportDirs", "testHarness", "caseMarker"]) {
        assert.deepEqual(r[k], first[k], `top-level ${k} mirrors the first candidate`);
      }
    });
  }
});
caseEnd();

caseBegin("MTD-uncovered-by-candidate", "skills/migrate-tests/scripts/detect.js");
test("MTD-uncovered-by-candidate: uncoveredByCandidate holds the sorted uncovered files of exactly each candidate; uncoveredTests is the first one's", async (t) => {
  for (const { name, files, want, other, candidates } of LAYOUTS.filter((l) => l.candidates)) {
    await t.test(name, () => {
      const r = require(DETECT).detect(tree(`by-candidate-${name}`, files));
      const sameKind = (c) => (c === "flat") === (candidates[0] === "flat");
      const expected = Object.fromEntries(candidates.map((c) => [c, asUncovered(sameKind(c) ? want : other)]));
      assert.deepEqual(r.uncoveredByCandidate, expected, "uncoveredByCandidate");
      assert.deepEqual(r.uncoveredTests, r.uncoveredByCandidate[r.candidates[0]], "uncoveredTests is the first candidate's");
    });
  }
});
caseEnd();

caseBegin("MTD-cli-proposal", "skills/migrate-tests/scripts/detect.js");
test("MTD-cli-proposal: detect.js --root <dir> prints the per-candidate proposal as JSON, exits 0 with an empty stderr, and writes no .agents.json", () => {
  const root = tree("cli-proposal", { "tests/a.sh": "", "tests/unit/x/y.sh": "" });
  const r = spawnSync(process.execPath, [DETECT, "--root", root], { cwd: TMP, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, `exit status; stderr: ${r.stderr}`);
  assert.equal(r.stderr, "", "stderr");
  assert.equal(fs.existsSync(path.join(root, ".agents.json")), false, ".agents.json is not written");
  const byTypeOrTarget = asUncovered([["tests/a.sh", "flat"], ["tests/unit/x/y.sh", "suite-subfile"]]);
  assert.deepEqual(JSON.parse(r.stdout).uncoveredByCandidate, {
    flat: asUncovered([["tests/unit/x/y.sh", "suite-subfile"]]),
    "by-type": byTypeOrTarget,
    "by-target": byTypeOrTarget,
  }, "uncoveredByCandidate");
});
caseEnd();

caseBegin("MTD-uncovered-tests-empty-tree", "skills/migrate-tests/scripts/detect.js");
test("MTD-uncovered-tests-empty-tree: no tests/ or an empty tests/ still answers uncoveredTests []", () => {
  const none = tree("layout-none", { "src/a.sh": "" });
  const empty = tree("layout-empty", { "src/a.sh": "" });
  fs.mkdirSync(path.join(empty, "tests"));
  for (const [name, root] of [["no tests/", none], ["empty tests/", empty]]) {
    assert.deepEqual(require(DETECT).detect(root).uncoveredTests, [], `${name}: uncoveredTests`);
  }
});
caseEnd();

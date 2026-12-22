"use strict";
// Tests: bin/workflow/test-diff-scope
// Tags: TL1, bin, run-tests, baseline, test-diff-scope, trace-deps, scope:issue-specific
// S5: the trace starts at the test, its resolvable header targets and its fixture dir, follows
// every static reference (a .md's repo paths, a directory's files, a stray literal, a path that
// exists at base or in the working tree) breadth
// first with each file once, and fails closed on a broken header, an over-2000 set, an
// unsupported file kind, and pester / pytest tests.

const { checkCase } = require("./common");

const T = "tests/bin/t.js";
const HEAD = "// Tests: lib/target.js\n";
const js = (...lines) => ({ [T]: HEAD + lines.join("\n") + "\n" });
const READ = (rel) => ["const fs = require(\"fs\");", "const path = require(\"path\");",
  `fs.readFileSync(path.join(__dirname, "${rel}"));`];
const MD_BASE = { ...js(...READ("../../docs/guide.md")),
  "docs/guide.md": "# Guide\n\nThe sample lives at `data/md-ref.txt`.\n", "data/md-ref.txt": "a\n" };
const CYCLE_BASE = {
  ...js("require(\"../lib/a\");"),
  "tests/lib/a.js": "require(\"./b\");\nmodule.exports = 1;\n",
  "tests/lib/b.js": "require(\"./a\");\nconst fs = require(\"fs\");\nconst path = require(\"path\");\n"
    + "fs.readFileSync(path.join(__dirname, \"../data/cyc.txt\"));\n",
  "tests/data/cyc.txt": "a\n",
};

const INSIDE = [
  { name: "repo-path-written-in-a-read-md", base: MD_BASE, change: { "data/md-ref.txt": "b\n" } },
  { name: "readdirSync-of-a-dir-covers-its-files",
    base: { ...js("const fs = require(\"fs\");", "const path = require(\"path\");",
      "fs.readdirSync(path.join(__dirname, \"fix\"));"), "tests/bin/fix/c1.txt": "a\n" },
    change: { "tests/bin/fix/c1.txt": "b\n" } },
  // A path that exists only at base still counts: the branch deleting it is a change.
  { name: "referenced-path-deleted-on-the-branch",
    base: { ...js(...READ("../data/del.txt")), "tests/data/del.txt": "a\n" },
    change: { "tests/data/del.txt": null } },
  { name: "stray-string-literal-naming-a-repo-path",
    base: { ...js("const NAME = \"data/lit.txt\";", "module.exports = NAME;"), "data/lit.txt": "a\n" },
    change: { "data/lit.txt": "b\n" } },
  { name: "cycle-a-b-with-a-changed-read", base: CYCLE_BASE, change: { "tests/data/cyc.txt": "b\n" } },
  { name: "stem-fixture-dir-changed", base: { ...js("module.exports = 0;"), "tests/bin/t/data.txt": "a\n" },
    change: { "tests/bin/t/data.txt": "b\n" } },
  { name: "feature-dir-fixture-changed", test: "tests/bin/feature-9/x.js",
    base: { "tests/bin/feature-9/x.js": HEAD + "module.exports = 0;\n", "tests/bin/feature-9/data.txt": "a\n" },
    change: { "tests/bin/feature-9/data.txt": "b\n" } },
];

const OUTSIDE = [
  { name: "md-reference-unchanged", base: MD_BASE },
  { name: "cycle-a-b-with-nothing-changed", base: CYCLE_BASE },
];

const many = {};
for (let i = 0; i < 2001; i++) many[`tests/many/f${i}.txt`] = `${i}\n`;

const UNDETERMINABLE = [
  { name: "no-tests-header", base: { [T]: "module.exports = 0;\n" } },
  { name: "header-with-no-resolvable-path", base: { [T]: "// Tests: lib/missing-target.js\nmodule.exports = 0;\n" } },
  { name: "more-than-2000-files", base: { ...js(...READ("../many").slice(0, 2),
    "fs.readdirSync(path.join(__dirname, \"../many\"));"), ...many } },
  { name: "unsupported-file-kind-read", base: { ...js(...READ("../data/blob.bin")), "tests/data/blob.bin": "\u0001\u0002\n" } },
  { name: "pester-test", test: "tests/bin/t.Tests.ps1",
    base: { "tests/bin/t.Tests.ps1": "# Tests: lib/target.js\nDescribe 'x' { It 'y' { 1 | Should -Be 1 } }\n" } },
  { name: "pytest-test", test: "tests/bin/test_t.py",
    base: { "tests/bin/test_t.py": "# Tests: lib/target.js\ndef test_x():\n    assert True\n" } },
];

const all = (cases, want) => () => {
  for (const c of cases) checkCase({ test: T, want, ...c });
};

module.exports = {
  inside: all(INSIDE, "inside"),
  outside: all(OUTSIDE, "outside"),
  undeterminable: all(UNDETERMINABLE, "undeterminable"),
};

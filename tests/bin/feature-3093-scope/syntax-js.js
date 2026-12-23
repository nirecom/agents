"use strict";
// Tests: bin/workflow/test-diff-scope
// Tags: TL1, bin, run-tests, baseline, test-diff-scope, js-syntax, scope:issue-specific
// S4 on js tests: a static reference (literal, path.join/__dirname constant, template) is a
// dependency; a tmp-origin value is not; a value the analyzer cannot evaluate is undeterminable,
// with the construct and its line number in the reason.

const { checkCase } = require("./common");

const T = "tests/bin/t.js";
const HEAD = "// Tests: lib/target.js\n";
const js = (...lines) => ({ [T]: HEAD + lines.join("\n") + "\n" });

const INSIDE = [
  {
    name: "literal-require-of-a-changed-helper-3187",
    base: { ...js("require(\"../lib/helper\");"), "tests/lib/helper.js": "module.exports = 1;\n" },
    change: { "tests/lib/helper.js": "module.exports = 2;\n" },
  },
  {
    name: "path-join-dirname-passed-to-openSync",
    base: { ...js("const fs = require(\"fs\");", "const path = require(\"path\");",
      "const p = path.join(__dirname, \"../data/in.txt\");", "fs.closeSync(fs.openSync(p, \"r\"));"),
    "tests/data/in.txt": "a\n" },
    change: { "tests/data/in.txt": "b\n" },
  },
  {
    name: "template-literal-path-passed-to-readFileSync",
    base: { ...js("const fs = require(\"fs\");", "fs.readFileSync(`${__dirname}/../data/tpl.txt`);"),
      "tests/data/tpl.txt": "a\n" },
    change: { "tests/data/tpl.txt": "b\n" },
  },
  {
    name: "second-level-file-read-by-an-unchanged-helper",
    base: { ...js("require(\"../lib/reader\");"),
      "tests/lib/reader.js": "const fs = require(\"fs\");\nconst path = require(\"path\");\n"
        + "module.exports = fs.readFileSync(path.join(__dirname, \"../data/deep.txt\"), \"utf8\");\n",
      "tests/data/deep.txt": "a\n" },
    change: { "tests/data/deep.txt": "b\n" },
  },
  {
    name: "header-target-changed",
    base: js("module.exports = 0;"),
    change: { "lib/target.js": "module.exports = 2;\n" },
  },
  {
    name: "node-implicit-profile-changed",
    base: js("module.exports = 0;"),
    change: { "bin/lib/test-wrappers/node.js": "\"use strict\";\nmodule.exports = { x: 1 };\n" },
  },
  // A known dependency in the diff decides inside even with an undeterminable reason; the trace runs past
  // the dynamic require on line 2 to reach the changed helper on line 3.
  {
    name: "changed-dependency-wins-over-an-earlier-dynamic-require",
    base: { ...js("require(process.argv[2]);", "require(\"../lib/helper\");"), "tests/lib/helper.js": "module.exports = 1;\n" },
    change: { "tests/lib/helper.js": "module.exports = 2;\n" },
  },
];

const OUTSIDE = [
  {
    name: "static-deps-all-unchanged",
    base: { ...js("require(\"../lib/helper\");", "const fs = require(\"fs\");", "const path = require(\"path\");",
      "fs.readFileSync(path.join(__dirname, \"../data/in.txt\"));"),
    "tests/lib/helper.js": "module.exports = 1;\n", "tests/data/in.txt": "a\n" },
  },
  {
    name: "tmp-origin-reference-only",
    base: js("const fs = require(\"fs\");", "const os = require(\"os\");", "const path = require(\"path\");",
      "fs.writeFileSync(path.join(os.tmpdir(), \"x\"), \"1\");",
      "fs.readFileSync(path.join(os.tmpdir(), \"x\"));"),
  },
];

const UNDETERMINABLE = [
  { name: "require-of-a-variable", line: 3, reason: /require/,
    base: js("const LIB = process.argv[2];", "require(LIB);") },
  { name: "spawn-of-claude", line: 3, reason: /claude|child_process|spawn/,
    base: js("const cp = require(\"child_process\");", "cp.spawnSync(\"claude\", [\"-p\", \"x\"]);") },
  { name: "openSync-of-a-dynamic-path", line: 4, reason: /openSync|fs/,
    base: js("const fs = require(\"fs\");", "const p = process.env.FIXTURE_PATH;", "fs.openSync(p, \"r\");") },
  { name: "destructured-fs-alias-on-a-dynamic-path", line: 3, reason: /readFileSync|fs|\br\b/,
    base: js("const { readFileSync: r } = require(\"fs\");", "r(process.argv[2]);") },
  { name: "fs-passed-into-a-function", line: 4, reason: /fs|use/,
    base: js("const fs = require(\"fs\");", "function use(m) { return m; }", "use(fs);") },
  { name: "npm-module-require", line: 2, reason: /lodash/,
    base: js("require(\"lodash\");") },
  { name: "dynamic-import-of-a-variable", line: 2, reason: /import/,
    base: js("import(process.argv[2]);") },
  { name: "eval-call", line: 2, reason: /eval/,
    base: js("eval(\"1\");") },
  { name: "new-function", line: 2, reason: /Function/,
    base: js("new Function(\"return 1\")();") },
];

// A relative path after process.chdir resolves against the chdir target, whatever the written order.
const FS = "const fs = require(\"fs\");";
const withData = (files) => ({ ...files, "lib/data.txt": "a\n" });
const CHDIR = withData(js(FS, "process.chdir(\"lib\");", "fs.readFileSync(\"data.txt\");"));
const CHDIR_JOINED = withData(js(FS, "const path = require(\"path\");",
  "process.chdir(path.join(__dirname, \"../../lib\"));", "fs.readFileSync(\"data.txt\");"));
const CHDIR_AFTER_READ = withData(js(FS, "const read = () => fs.readFileSync(\"data.txt\");",
  "process.chdir(\"lib\");", "read();"));
const CHDIR_IN_HELPER = withData({ ...js(FS, "require(\"../lib/enter\");", "fs.readFileSync(\"data.txt\");"),
  "tests/lib/enter.js": "process.chdir(\"lib\");\n" });
const DATA_CHANGED = { "lib/data.txt": "b\n" };

const CHDIR_INSIDE = [
  { name: "chdir-literal-then-readFileSync", base: CHDIR, change: DATA_CHANGED },
  { name: "chdir-path-join-then-readFileSync", base: CHDIR_JOINED, change: DATA_CHANGED },
  { name: "read-written-in-a-function-above-the-chdir", base: CHDIR_AFTER_READ, change: DATA_CHANGED },
  { name: "chdir-in-a-required-helper", base: CHDIR_IN_HELPER, change: DATA_CHANGED },
];

const CHDIR_OUTSIDE = [
  { name: "chdir-literal-unchanged", base: CHDIR },
  { name: "chdir-path-join-unchanged", base: CHDIR_JOINED },
  { name: "read-written-in-a-function-above-the-chdir-unchanged", base: CHDIR_AFTER_READ },
  { name: "chdir-in-a-required-helper-unchanged", base: CHDIR_IN_HELPER },
  // A tmp-origin chdir target is ignored: neither a base nor an error.
  { name: "chdir-into-the-tmp-dir", base: js("const os = require(\"os\");", "process.chdir(os.tmpdir());") },
];

const CHDIR_UNRESOLVED = [
  { name: "chdir-to-an-argv-value", line: 2, reason: /chdir/, base: js("process.chdir(process.argv[2]);") },
  { name: "chdir-to-an-env-value", line: 3, reason: /chdir/,
    base: js("const D = process.env.FIXTURE_DIR;", "process.chdir(D);") },
];

const all = (cases, want) => () => {
  for (const c of cases) checkCase({ test: T, want, ...c });
};

// An fs walker handed the repo root sees files the trace never lists, so an unrelated diff is not outside.
const PATH = "const path = require(\"path\");";
const ROOT_WALKS = [
  { name: "readdirSync-of-dirname-two-up", line: 4, reason: /over the repo root/,
    base: js(FS, PATH, "fs.readdirSync(path.join(__dirname, \"../..\"));") },
  { name: "readdirSync-of-dot", line: 3, reason: /over the repo root/, base: js(FS, "fs.readdirSync(\".\");") },
];
const BELOW_ROOT_WALKS = [
  { name: "readdirSync-of-a-subdir", base: js(FS, PATH, "fs.readdirSync(path.join(__dirname, \"../../lib\"));") },
];

module.exports = {
  rootWalks: all(ROOT_WALKS, "undeterminable"),
  belowRootWalks: all(BELOW_ROOT_WALKS, "outside"),
  inside: all(INSIDE, "inside"),
  outside: all(OUTSIDE, "outside"),
  undeterminable: all(UNDETERMINABLE, "undeterminable"),
  chdirInside: all(CHDIR_INSIDE, "inside"),
  chdirOutside: all(CHDIR_OUTSIDE, "outside"),
  chdirUnresolved: all(CHDIR_UNRESOLVED, "undeterminable"),
};

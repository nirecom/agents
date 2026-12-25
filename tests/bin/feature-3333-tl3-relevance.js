"use strict";
// lang-check: ignore — the Japanese file name below is test data for a non-ASCII candidate path.
// tests/bin/feature-3333-tl3-relevance.js
// Tests: bin/lib/tl3-relevance.js, bin/lib/tl3-relevance/loads-js.js, bin/lib/tl3-relevance/loads-md.js, bin/lib/tl3-relevance/loads-sh.js, bin/lib/tl3-relevance/tree.js
// Tags: TL1, bin, select-tests, tl3, test-selection, scope:issue-specific
// Issue #3333: which TL3 tests a diff can break. Every row builds a small target repo, feeds
// `diff<TAB>path` / `candidate<TAB>path` lines to the real CLI and compares the printed candidates.
// TL3 gap: the header declarations of the real TL3 files, and whether a TL3 left out of a real PR
// would have failed there. The nightly full run and the before/after comparison of the PR cover them.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const CLI = path.join(__dirname, "..", "..", "bin", "lib", "tl3-relevance.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-relevance-"));
const restore = isolate();
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const slash = (p) => p.replace(/\\/g, "/");

// chmod cannot make a file unreadable on Windows or for root, so the child's fs refuses it instead.
const DENY = path.join(TMP, "deny-read.js");
fs.writeFileSync(DENY, `"use strict";
const fs = require("fs");
const deny = (p) => String(p).replace(/\\\\/g, "/").endsWith("/" + process.env.TL3_FIXTURE_UNREADABLE);
const refused = () => Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
for (const [owner, name] of [[fs, "readFileSync"], [fs, "openSync"]]) {
  const real = owner[name];
  owner[name] = function (p, ...rest) { if (deny(p)) throw refused(); return real.call(this, p, ...rest); };
}
`);

let seq = 0;
function repo(files) {
  const root = path.join(TMP, `repo-${(seq += 1)}`);
  for (const [rel, body] of Object.entries({ "src/unrelated.js": "", ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

function select(rootArg, diff, candidates, unreadable) {
  const env = { ...process.env };
  if (unreadable) {
    env.TL3_FIXTURE_UNREADABLE = unreadable;
    env.NODE_OPTIONS = `--require "${slash(DENY)}"`;
  }
  const lines = [...diff.map((p) => `diff\t${p}`), ...candidates.map((p) => `candidate\t${p}`)];
  const r = spawnSync(process.execPath, [CLI, rootArg], {
    input: lines.map((l) => `${l}\n`).join(""), encoding: "utf8", timeout: 30000, cwd: TMP, env,
  });
  assert.equal(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  return r.stdout.split("\n").filter((l) => l !== "");
}

const SH = "tests/bin/TL3-sample.sh";
const JS = "tests/bin/TL3-sample.js";
const shTest = (targets, extra = "") => `#!/usr/bin/env bash\n# Tests: ${targets}\n# Tags: TL3\n${extra}`;
const OTHER = "src/unrelated.js";

// Row: [name, declared targets, other files, changed path, selected?, option]
function rows(table) {
  for (const [name, targets, files, changed, want, opt = {}] of table) {
    test(name, () => {
      const root = repo({ [SH]: shTest(targets), ...files });
      const cand = `${slash(root)}/${SH}`;
      assert.deepEqual(select(slash(root), [changed], [cand], opt.unreadable), want ? [cand] : [], name);
    });
  }
}

const T = "bin/target.js";
const plain = { [T]: "module.exports = 1;\n" };

caseBegin("declared-target", "bin/lib/tl3-relevance.js");
rows([
  ["selects when the declared target changed", T, plain, T, true],
  ["selects when the second declared target changed", `bin/other.js,${T}`, { ...plain, "bin/other.js": "" }, T, true],
  ["selects nothing when an unrelated file changed", T, plain, OTHER, false],
  ["selects when the TL3 file itself changed", T, plain, SH, true],
  ["selects when a file of the TL3's own directory changed", T, { ...plain, "tests/bin/TL3-sample/main.sh": "" }, "tests/bin/TL3-sample/main.sh", true],
  ["selects when a file of the directory named after the target changed", T, { ...plain, "bin/target/part.js": "" }, "bin/target/part.js", true],
  ["selects when the declared target was deleted", T, {}, T, true],
  ["selects when the declared target was renamed and the diff names only the new path", T, { "bin/renamed.js": "" }, "bin/renamed.js", true],
  ["selects when the declared target cannot be read", T, plain, OTHER, true, { unreadable: T }],
  ["reads headers and references with CRLF line ends", "bin/t.sh",
    { [SH]: shTest("bin/t.sh").replace(/\n/g, "\r\n"), "bin/t.sh": "#!/bin/bash\r\n. \"$ROOT/bin/lib/dep.sh\"\r\n", "bin/lib/dep.sh": "" }, OTHER, false],
  ["selects when the TL3 has no Tests header", T, { ...plain, [SH]: "#!/bin/bash\n" }, OTHER, true],
  ["selects when the TL3 file cannot be read", T, plain, OTHER, true, { unreadable: SH }],
]);
caseEnd();

caseBegin("declared-directory", "bin/lib/tl3-relevance/tree.js");
const dir = { "bin/pack/a.js": 'require("../dep");\n', "bin/pack/deep/b.sh": "#!/bin/bash\n", "bin/dep.js": "" };
rows([
  ["selects when a file below a declared directory changed", "bin/pack", dir, "bin/pack/deep/b.sh", true],
  ["selects when a file loaded from a declared directory changed", "bin/pack", dir, "bin/dep.js", true],
  ["selects nothing when a file outside a declared directory changed", "bin/pack", dir, OTHER, false],
  ["selects when a declared directory holds a file of an unexamined kind", "bin/pack", { ...dir, "bin/pack/c.py": "" }, OTHER, true],
]);
caseEnd();

// js(body) — the declared target requires bin/lib/dep.js, which itself requires bin/lib/far.js.
const js = (body, more = {}) => ({ [T]: `${body}\n`, "bin/lib/dep.js": 'require("./far");\n', "bin/lib/far.js": "", ...more });
const DEP = "bin/lib/dep.js";
const relReq = js('const d = require("./lib/dep");');
const dirJoin = js('const d = require(path.join(__dirname, "lib", "dep.js"));');
const varJoin = js('const d = require(path.join(ROOT, "bin/lib", "dep.js"));');
const CLI_T = "bin/tool";
const shebangNode = { [CLI_T]: '#!/usr/bin/env node\nrequire("./lib/dep");\n', [DEP]: "" };

caseBegin("js-target-loads", "bin/lib/tl3-relevance/loads-js.js");
rows([
  ["js: selects when a relative require changed", T, relReq, DEP, true],
  ["js: ignores an unrelated change beside a relative require", T, relReq, OTHER, false],
  ["js: does not follow a second step", T, relReq, "bin/lib/far.js", false],
  ["js: selects when a relative import changed", T, js('import d from "./lib/dep.js";'), DEP, true],
  ["js: selects when the index.js of a required directory changed", T, { [T]: 'require("./pack");\n', "bin/pack/index.js": "" }, "bin/pack/index.js", true],
  ["js: a package or builtin require is not a dependency", T, js('require("fs"); require("node:path"); require("semver");'), OTHER, false],
  ["js: resolves path.join from __dirname", T, dirJoin, DEP, true],
  ["js: a resolved path.join from __dirname ignores an unrelated change", T, dirJoin, OTHER, false],
  ["js: resolves path.join from a variable by its fixed part", T, varJoin, DEP, true],
  ["js: a resolved path.join from a variable ignores an unrelated change", T, varJoin, OTHER, false],
  ["js: selects when path.join ends in a variable", T, js("require(path.join(__dirname, name));"), OTHER, true],
  ["js: selects when the fixed part of path.join matches no file", T, js('require(path.join(ROOT, "gone/dep.js"));'), OTHER, true],
  ["js: selects when the fixed part of path.join matches two files", T, js('require(path.join(ROOT, "twin.js"));', { "a/twin.js": "", "b/twin.js": "" }), OTHER, true],
  ["js: selects when a require takes a variable", T, js("require(name);"), OTHER, true],
  ["js: selects when a require takes a template with a variable", T, js("require(`./lib/${name}`);"), OTHER, true],
  ["js: selects when an import takes a variable", T, js("import(name);"), OTHER, true],
  ["js: selects when a relative require matches no file", T, js('require("./gone");'), OTHER, true],
  ["js: one unresolved require selects beside a resolved one", T, js('require("./lib/dep"); require(name);'), OTHER, true],
  ["js: a node shebang makes an extensionless target js", CLI_T, shebangNode, DEP, true],
  ["js: a node shebang target ignores an unrelated change", CLI_T, shebangNode, OTHER, false],
]);
caseEnd();

const S = "bin/target.sh";
const SDEP = "bin/lib/dep.sh";
const sh = (body, more = {}) => ({ [S]: `#!/bin/bash\n${body}\n`, [SDEP]: '. "$ROOT/bin/lib/far.sh"\n', "bin/lib/far.sh": "", ...more });
const srcVar = sh('source "$ROOT/bin/lib/dep.sh"');
const dotSub = sh('. "$(dirname "${BASH_SOURCE[0]}")/lib/dep.sh"');
const twins = sh('. "$DIR/parts/twin.sh"', { "a/parts/twin.sh": "", "b/parts/twin.sh": "" });

caseBegin("sh-target-loads", "bin/lib/tl3-relevance/loads-sh.js");
rows([
  ["sh: selects when a file read by source changed", S, srcVar, SDEP, true],
  ["sh: ignores an unrelated change beside source", S, srcVar, OTHER, false],
  ["sh: does not follow a second step", S, srcVar, "bin/lib/far.sh", false],
  ["sh: selects when a file read by the dot command changed", S, dotSub, SDEP, true],
  ["sh: ignores an unrelated change beside the dot command", S, dotSub, OTHER, false],
  ["sh: selects when the first of several matching files changed", S, twins, "a/parts/twin.sh", true],
  ["sh: selects when the second of several matching files changed", S, twins, "b/parts/twin.sh", true],
  ["sh: ignores an unrelated change beside several matching files", S, twins, OTHER, false],
  ["sh: selects when the sourced path has no fixed part", S, sh('. "$FILE"'), OTHER, true],
  ["sh: selects when the fixed part matches no file", S, sh('. "$ROOT/bin/lib/gone.sh"'), OTHER, true],
  ["sh: a command that is only run is not a loaded file", S, sh('bash "$ROOT/bin/lib/dep.sh"'), SDEP, false],
  ["sh: a bash shebang makes an extensionless target sh", CLI_T, { [CLI_T]: '#!/usr/bin/env bash\n. "$ROOT/bin/lib/dep.sh"\n', [SDEP]: "" }, SDEP, true],
  ["sh: a sh shebang target ignores an unrelated change", CLI_T, { [CLI_T]: '#!/bin/sh\n. "$ROOT/bin/lib/dep.sh"\n', [SDEP]: "" }, OTHER, false],
]);
caseEnd();

const M = "skills/demo/SKILL.md";
const md = (body) => ({ [M]: `# Demo\n\n${body}\n`, "bin/tool-a.sh": "", "bin/tool-b.sh": "", "skills/x/NOTE.md": "" });
const glob = md("Run `bin/tool-*.sh`.");
const slot = md("Read `skills/<name>/NOTE.md`.");

caseBegin("md-target-mentions", "bin/lib/tl3-relevance/loads-md.js");
rows([
  ["md: selects when a mentioned repo path changed", M, md("Run `bin/tool-a.sh`."), "bin/tool-a.sh", true],
  ["md: ignores a file the text does not mention", M, md("Run `bin/tool-a.sh`."), "bin/tool-b.sh", false],
  ["md: drops a leading variable from a mentioned path", M, md('Run `bash "$ROOT/bin/tool-a.sh" --x`.'), "bin/tool-a.sh", true],
  ["md: selects when a file matching a * changed", M, glob, "bin/tool-b.sh", true],
  ["md: ignores a file a * does not match", M, glob, OTHER, false],
  ["md: selects when a file matching a <slot> changed", M, slot, "skills/x/NOTE.md", true],
  ["md: ignores a file a <slot> does not match", M, slot, "bin/tool-a.sh", false],
  ["md: selects when a path below an existing directory matches no file", M, md("Run `bin/gone.sh`."), OTHER, true],
  ["md: ignores a path whose first part is no repo directory", M, md("See `elsewhere/gone.sh`."), OTHER, false],
]);
caseEnd();

caseBegin("data-and-other-kinds", "bin/lib/tl3-relevance.js");
for (const ext of ["json", "jsonl", "yaml", "txt"]) {
  const f = `conf/data.${ext}`;
  const files = { [f]: '"bin/tool-a.sh"\n', "bin/tool-a.sh": "" };
  rows([
    [`${ext}: selects when the data file changed`, f, files, f, true],
    [`${ext}: a path written in the data is not a dependency`, f, files, "bin/tool-a.sh", false],
  ]);
}
rows([
  ["selects on any change when the target is py", "bin/t.py", { "bin/t.py": "" }, OTHER, true],
  ["selects on any change when the target is ps1", "bin/t.ps1", { "bin/t.ps1": "" }, OTHER, true],
  ["selects on any change when the shebang is python", CLI_T, { [CLI_T]: "#!/usr/bin/env python3\n" }, OTHER, true],
  ["selects on any change when an extensionless target has no shebang", CLI_T, { [CLI_T]: "text\n" }, OTHER, true],
]);
caseEnd();

caseBegin("always-declaration", "bin/lib/tl3-relevance.js");
const ALWAYS = "TL3-select: always — nightly skips it";
const atLine = (n) => `${shTest(T)}${"#\n".repeat(n - 4)}# ${ALWAYS}\n`;
rows([
  ["always: selects on an unrelated change", T, { ...plain, [SH]: atLine(4) }, OTHER, true],
  ["always: is read on line 10", T, { ...plain, [SH]: atLine(10) }, OTHER, true],
  ["always: is ignored on line 11", T, { ...plain, [SH]: atLine(11) }, OTHER, false],
]);
test("always: a js TL3 declares it in a // comment", () => {
  const root = slash(repo({ ...plain, [JS]: `// Tests: ${T}\n// ${ALWAYS}\n` }));
  assert.deepEqual(select(root, [OTHER], [`${root}/${JS}`]), [`${root}/${JS}`]);
});
test("a js TL3 declares its targets in a // comment", () => {
  const root = slash(repo({ ...plain, [JS]: `// Tests: ${T}\n` }));
  assert.deepEqual(select(root, [T], [`${root}/${JS}`]), [`${root}/${JS}`]);
  assert.deepEqual(select(root, [OTHER], [`${root}/${JS}`]), []);
});
caseEnd();

caseBegin("dynamic-load-added-later", "bin/lib/tl3-relevance.js");
for (const [target, before, added] of [[T, "module.exports = 1;\n", "require(name);\n"], [S, "#!/bin/bash\n", '. "$FILE"\n']]) {
  test(`starts selecting once ${target} gains a dynamic load`, () => {
    const root = slash(repo({ [SH]: shTest(target), [target]: before }));
    assert.deepEqual(select(root, [OTHER], [`${root}/${SH}`]), []);
    fs.appendFileSync(path.join(root, target), added);
    assert.deepEqual(select(root, [OTHER], [`${root}/${SH}`]), [`${root}/${SH}`]);
  });
}
caseEnd();

const HELPERS = ["tests/lib/tl3-claude.sh", "tests/lib/tl3-claude.js", "tests/lib/tl3-claude-bin.sh",
  "tests/lib/tl3-launch-policy.js", "tests/lib/tl3-fixture-home.sh", "hooks/lib/tl3-launch-ledger.js"];
const helperTree = {
  ...plain,
  ...Object.fromEntries(HELPERS.map((h) => [h, ""])),
  "tests/bin/TL3-body.sh": shTest(T, '. "$ROOT/tests/lib/tl3-claude.sh"\ntl3_claude -- -p hi\n'),
  "tests/bin/TL3-own-dir.sh": shTest(T, '. "$(dirname "$0")/TL3-own-dir/main.sh"\n'),
  "tests/bin/TL3-own-dir/main.sh": "tl3_claude -- -p hi\n",
  "tests/bin/TL3-js.js": `// Tests: ${T}\nconst { spawnSyncTl3 } = require("../lib/tl3-claude");\n`,
  "tests/bin/TL3-no-claude.sh": shTest(T, "echo no real session here\n"),
};
const helperCandidates = Object.keys(helperTree).filter((f) => /^tests\/bin\/TL3-[^/]+$/.test(f));
const USERS = ["tests/bin/TL3-body.sh", "tests/bin/TL3-js.js", "tests/bin/TL3-own-dir.sh"];

function selectHelper(changed, unreadable) {
  const root = slash(repo(helperTree));
  const got = select(root, [changed], helperCandidates.map((c) => `${root}/${c}`), unreadable);
  return got.map((c) => c.slice(root.length + 1)).sort();
}

caseBegin("launch-helper-change", "bin/lib/tl3-relevance.js");
for (const helper of HELPERS) {
  test(`${helper}: selects every TL3 that uses the helper and no other`, () => assert.deepEqual(selectHelper(helper), USERS));
}
test("a TL3 that uses the helper is not selected by an unrelated change", () => assert.deepEqual(selectHelper(OTHER), []));
test("a helper change selects a TL3 whose own directory cannot be read", () => {
  assert.deepEqual(selectHelper(HELPERS[0], "tests/bin/TL3-own-dir/main.sh"), USERS);
});
caseEnd();

const win = process.platform === "win32";
const FORMS = win
  ? { windows: (p) => path.resolve(p), mixed: slash, msys: (p) => slash(p).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`) }
  : { posix: (p) => p };

caseBegin("path-spelling", "bin/lib/tl3-relevance.js");
for (const [rootForm, toRoot] of Object.entries(FORMS)) {
  for (const [candForm, toCand] of Object.entries(FORMS)) {
    test(`${rootForm} root, ${candForm} candidates: prints only the related one, spelled as given`, () => {
      const root = repo({ [SH]: shTest(T), ...plain, "tests/bin/TL3-idle.sh": shTest("bin/idle.js"), "bin/idle.js": "" });
      const [hit, idle] = [SH, "tests/bin/TL3-idle.sh"].map((c) => toCand(path.join(root, c)));
      assert.deepEqual(select(toRoot(root), [T], [idle, hit]), [hit]);
    });
  }
}
test("a repo-relative candidate comes back repo-relative", () => {
  const root = repo({ [SH]: shTest(T), ...plain });
  assert.deepEqual(select(root, [T], [SH]), [SH]);
  assert.deepEqual(select(root, [OTHER], [SH]), []);
});
test("a candidate with a space and Japanese letters comes back unchanged", () => {
  const name = "tests/bin/TL3-確認 用.sh";
  const root = slash(repo({ [name]: shTest(T), ...plain }));
  assert.deepEqual(select(root, [T], [`${root}/${name}`]), [`${root}/${name}`]);
});
test("no candidate gives empty output and exit 0", () => {
  const root = repo(plain);
  assert.deepEqual(select(root, [T], []), []);
  assert.deepEqual(select(root, [], []), []);
});
caseEnd();

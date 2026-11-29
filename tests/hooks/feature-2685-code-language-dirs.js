"use strict";
// Tests: hooks/lib/test-gates/code-language.js
// Tags: TL2, hooks, test-language-registry, test-language-match, scope:issue-specific, dup-group-keep:time-hard-limit
// #2685 S2: tokenLanguages expands a directory token to its tracked files' languages (registry id
// order), classifyPath sorts a path into supported:<id> / unsupported / non-code from the registry
// data alone, and tokenLanguage stays as it was. Fixture repo in a temp dir; the real table is read.
// TL3 gap (what this test does NOT catch):
// - a real 800-file directory's ls-files cost inside the pre-commit time budget
// - git builds whose ls-files -z output differs (core.quotePath, sparse checkouts)
// Mitigation: the branch's pre-commit run on this repo (hooks/ is such a directory).
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const CHECKOUT = path.resolve(__dirname, "..", "..");
const CL_PATH = path.join(CHECKOUT, "hooks", "lib", "test-gates", "code-language.js");
const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2685-cld-"));
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const REPO = path.join(ROOT, "repo").replace(/\\/g, "/");
const NOT_A_REPO = path.join(ROOT, "plain").replace(/\\/g, "/");
const TRACKED = {
  "lib/only-js/a.js": "module.exports = 1;\n",
  "lib/only-js/b.mjs": "export default 1;\n",
  "lib/mixed/a.js": "module.exports = 1;\n",
  "lib/mixed/z.sh": "echo z\n",
  "bin/nodetool": "#!/usr/bin/env node\nconsole.log(1);\n",
  "bin/rubytool": "#!/usr/bin/env ruby\nputs 1\n",
  "bin/plaintext": "no shebang here\n",
  "lib/r/x.rb": "puts 1\n",
  "lib/x.xyz": "data\n",
  "lib/tool.xyz": "#!/usr/bin/env ruby\nputs 1\n",
  "lib/odd.sh": "#!/usr/bin/env node\nconsole.log(1);\n",
  "lib/odd.js": "#!/usr/bin/env ruby\nputs 1\n",
  "lib/docs-only/a.md": "# a\n",
  "lib/docs-only/b.txt": "b\n",
  "docs/readme.md": "# readme\n",
};
const UNTRACKED = { "lib/untracked-only/u.js": "module.exports = 1;\n", "lib/mixed/new.rb": "puts 1\n" };

function write(base, files) {
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(base, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
}
function git(...args) {
  const r = spawnSync("git", ["-C", REPO, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}
fs.mkdirSync(REPO);
gitInit(REPO);
git("config", "user.email", "t@example.com");
git("config", "user.name", "t");
git("config", "core.autocrlf", "false");
write(REPO, TRACKED);
git("add", "-A");
git("commit", "-q", "-m", "fixture");
write(REPO, UNTRACKED);
fs.mkdirSync(NOT_A_REPO);
write(NOT_A_REPO, { "lib/a.js": "module.exports = 1;\n" });

const CL = require(CL_PATH);
// fn(name) — the export, or an assertion failure naming it (so one missing export fails its own cases).
function fn(name) {
  assert.strictEqual(typeof CL[name], "function", `code-language.js exports ${name}`);
  return CL[name];
}
const langs = (tok, root = REPO) => fn("tokenLanguages")(tok, { root });
const cls = (rel, root = REPO) => fn("classifyPath")(rel, { root });

caseBegin("exports-shape", "hooks/lib/test-gates/code-language.js");
test("the module exports exactly tokenLanguage, tokenLanguages, classifyPath, globRe", () => {
  assert.deepStrictEqual(Object.keys(CL).sort(), ["classifyPath", "globRe", "tokenLanguage", "tokenLanguages"]);
});
caseEnd();

caseBegin("token-language-compatible", "hooks/lib/test-gates/code-language.js");
test("tokenLanguage keeps its single-file answers", () => {
  const one = (t) => CL.tokenLanguage(t, { root: REPO });
  assert.strictEqual(one("lib/only-js/a.js"), "js");
  assert.strictEqual(one("lib/mixed/z.sh"), "bash");
  assert.strictEqual(one("bin/nodetool"), "js");
  assert.strictEqual(one("bin/rubytool"), null);
  assert.strictEqual(one("lib/r/x.rb"), null);
  assert.strictEqual(one("docs/readme.md"), null);
  assert.ok(CL.globRe("*.js").test("a.js") && !CL.globRe("*.js").test("a.json"));
});
caseEnd();

caseBegin("token-languages-file", "hooks/lib/test-gates/code-language.js");
test("a tracked file gives its one language; a tracked non-code file gives none", () => {
  assert.deepStrictEqual(langs("lib/only-js/a.js"), ["js"]);
  assert.deepStrictEqual(langs("lib/mixed/z.sh"), ["bash"]);
  assert.deepStrictEqual(langs("bin/nodetool"), ["js"]);
  assert.deepStrictEqual(langs("docs/readme.md"), []);
});
caseEnd();

caseBegin("token-languages-directory", "hooks/lib/test-gates/code-language.js");
test("a directory gives the union of its tracked files' languages in registry id order", () => {
  assert.deepStrictEqual(langs("lib/only-js"), ["js"]);
  // a.js sorts before z.sh, but bash precedes js in the table.
  assert.deepStrictEqual(langs("lib/mixed"), ["bash", "js"]);
  assert.deepStrictEqual(langs("lib/docs-only"), []);
  // The untracked new.rb under lib/mixed adds nothing.
  assert.deepStrictEqual(langs("bin"), ["js"]);
});
caseEnd();

caseBegin("token-languages-empty-cases", "hooks/lib/test-gates/code-language.js");
test("an untracked-only directory, a missing token and a failing ls-files give an empty list", () => {
  assert.deepStrictEqual(langs("lib/untracked-only"), []);
  assert.deepStrictEqual(langs("lib/no-such-dir"), []);
  assert.deepStrictEqual(langs("lib/no-such.js"), []);
  assert.deepStrictEqual(langs("lib", NOT_A_REPO), []);
});
caseEnd();

caseBegin("token-languages-idempotent", "hooks/lib/test-gates/code-language.js");
test("asking twice gives the same answer", () => {
  assert.deepStrictEqual(langs("lib/mixed"), langs("lib/mixed"));
  assert.deepStrictEqual(cls("lib/r/x.rb"), cls("lib/r/x.rb"));
});
caseEnd();

caseBegin("classify-path-boundary", "hooks/lib/test-gates/code-language.js");
test("classifyPath: supported:<id>, unsupported (listed glob or unregistered shebang), non-code", () => {
  assert.strictEqual(cls("lib/only-js/a.js"), "supported:js");
  assert.strictEqual(cls("lib/mixed/z.sh"), "supported:bash");
  assert.strictEqual(cls("bin/nodetool"), "supported:js");
  assert.strictEqual(cls("lib/r/x.rb"), "unsupported");
  assert.strictEqual(cls("bin/rubytool"), "unsupported");
  assert.strictEqual(cls("lib/tool.xyz"), "unsupported");
  assert.strictEqual(cls("lib/x.xyz"), "non-code");
  assert.strictEqual(cls("bin/plaintext"), "non-code");
  assert.strictEqual(cls("docs/readme.md"), "non-code");
});
caseEnd();

caseBegin("classify-path-extension-wins", "hooks/lib/test-gates/code-language.js");
test("a matching extension decides the language; its shebang is not read", () => {
  assert.strictEqual(cls("lib/odd.sh"), "supported:bash");
  assert.strictEqual(cls("lib/odd.js"), "supported:js");
});
caseEnd();

// The unsupported list comes from the table: a fixture glob put into the (cached) loaded table
// before first use changes the answer. Run in a child so the mutation cannot leak into other cases.
caseBegin("classify-path-data-driven", "hooks/lib/test-gates/code-language.js");
test("a glob added to unsupportedCodeLanguages makes that extension unsupported", () => {
  fs.writeFileSync(path.join(REPO, "lib", "q.zzq"), "data\n");
  git("add", "lib/q.zzq");
  const script = [
    "const [tlr, cl, root] = process.argv.slice(1);",
    "const t = require(tlr).loadRegistry();",
    "t.unsupportedCodeLanguages = [{ id: 'fixture-lang', sourcePatterns: ['*.zzq'] }];",
    "const c = require(cl);",
    "process.stdout.write(JSON.stringify([c.classifyPath('lib/q.zzq', { root }), c.classifyPath('lib/r/x.rb', { root })]));",
  ].join("\n");
  const r = spawnSync(process.execPath, ["-e", script, path.join(CHECKOUT, "hooks", "lib", "test-language-registry.js"), CL_PATH, REPO], { encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  // x.rb is non-code here: the table's own list was replaced by the fixture one.
  assert.deepStrictEqual(JSON.parse(r.stdout), ["unsupported", "non-code"]);
  assert.strictEqual(cls("lib/q.zzq"), "non-code");
});
caseEnd();

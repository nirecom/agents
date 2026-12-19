"use strict";
// tool-flags cases of tests/bin/feature-1452-md-contracts.js (#1452): which spellings declare a
// flag, and which files a tool reaches through its requires and sources. Holds no case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { ROOT_REF } = require("./fixtures");
const { contract } = require("./check-cases");

const call = (tool, flag) => `run \`node "${ROOT_REF}/${tool}" ${flag} x\`\n`;

function declarationForms(F) {
  const rows = [
    ["a bare word in a // comment and a variable name", "// gamma is handled elsewhere\nconst gamma = 1;\n", 1],
    ["a usage line in a # comment", "# usage: tool --gamma <x>\n", 1],
    ["a parenthesized (--gamma) in a comment", "// see (--gamma)\n# usage (--gamma)\n/* (--gamma) */\n", 1],
    ['a bare "gamma=" prefix without dashes', 'if (a.startsWith("gamma=")) {}\n', 1],
    ['a quoted "--gamma"', 'if (a === "--gamma") {}\n', 0],
    ['a quoted "--gamma=" prefix', 'if (a.startsWith("--gamma=")) {}\n', 0],
    ['a quoted bare "gamma" in a name list', 'const V = ["gamma"];\n', 0],
    ["a shell case arm --gamma)", "  --gamma) x=1 ;;\n", 0],
    ["a shell case arm --alpha|--gamma)", "  --alpha|--gamma) x=1 ;;\n", 0],
    ["a shell case arm --gamma=*)", "  --gamma=*) x=1 ;;\n", 0],
    ["a parseArgs option", "parseArgs({ options: { gamma: { type: 'string' } } });\n", 0],
    ["a property read args.gamma", "if (args.gamma) {}\n", 0],
  ];
  test("tool-flags: only a parser declaration form makes a flag known", () => {
    for (const [title, src, want] of rows) {
      const r = F.run(["--root", F.tree({ "CLAUDE.md": call("bin/tool.js", "--gamma"), "bin/tool.js": src }), "--only", "tool-flags"]);
      assert.strictEqual(r.rc, want, `${title}: ${r.out}${r.err}`);
      if (want === 1) assert.match(r.out, /^tool-flags: CLAUDE\.md: passes --gamma to bin\/tool\.js, whose files never mention it$/m, title);
    }
  });
  test("tool-flags: a dashed flag is not satisfied by a property read", () => {
    const r = F.run(["--root", F.tree({ "CLAUDE.md": call("bin/tool.js", "--dry-run"), "bin/tool.js": "if (args.dry) {}\n" }), "--only", "tool-flags"]);
    assert.strictEqual(r.rc, 1, r.out + r.err);
  });
}

function requireFollowing(F) {
  const helper = 'if (a === "--gamma") {}\n';
  contract(F, "a require(path.join(X_ROOT, ...)) is followed from the checkout root", "tool-flags",
    { "CLAUDE.md": call("bin/tool.js", "--gamma"), "bin/tool.js": 'require(path.join(AGENTS_ROOT, "bin", "shared", "helper.js"));\n', "bin/shared/helper.js": helper },
    { "bin/tool.js": "// no require\n" }, "passes --gamma to bin/tool.js");
  contract(F, "a require(path.join(__dirname, ...)) is followed from the tool's directory", "tool-flags",
    { "CLAUDE.md": call("bin/tool.js", "--gamma"), "bin/tool.js": 'require(path.join(__dirname, "parts", "p.js"));\n', "bin/parts/p.js": helper },
    { "bin/tool.js": "// no require\n" }, "passes --gamma to bin/tool.js");
  contract(F, "a shell source of $X_DIR/<file> is followed", "tool-flags",
    { "CLAUDE.md": call("bin/tool.sh", "--gamma"), "bin/tool.sh": 'source "$SCRIPT_DIR/helpers/h.sh"\n', "bin/helpers/h.sh": "  --gamma) x=1 ;;\n" },
    { "bin/tool.sh": "true\n" }, "passes --gamma to bin/tool.sh");
  contract(F, "a dot source is followed transitively", "tool-flags",
    { "CLAUDE.md": call("bin/tool.sh", "--gamma"), "bin/tool.sh": '. "$LIB_DIR/a.sh"\n', "bin/a.sh": 'require("./b.js");\n', "bin/b.js": helper },
    { "bin/a.sh": "true\n" }, "passes --gamma to bin/tool.sh");
  contract(F, "bin/lib/<name>/ belongs to the tool without a require", "tool-flags",
    { "CLAUDE.md": call("bin/tool.js", "--gamma"), "bin/tool.js": "main();\n", "bin/lib/tool/args.js": helper },
    { "bin/lib/tool/args.js": "// moved\n" }, "passes --gamma to bin/tool.js");
}

module.exports = { declarationForms, requireFollowing };

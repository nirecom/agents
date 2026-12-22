"use strict";
// Tests: bin/workflow/test-diff-scope
// Tags: TL1, bin, run-tests, baseline, test-diff-scope, bash-syntax, scope:issue-specific
// S4 on bash tests: once-assigned variables and the dirname shapes resolve statically; mktemp
// values are tmp-origin; a dynamic expansion, a command off the allowlist, an interpreter, or a
// cwd-implicit form is undeterminable, with the command and its line number in the reason.

const assert = require("node:assert/strict");
const path = require("node:path");
const { REPO, checkCase, depsOf } = require("./common");

const T = "tests/bin/t.sh";
const HEAD = "#!/usr/bin/env bash\n# Tests: lib/target.sh\n";
const sh = (...lines) => ({ [T]: HEAD + lines.join("\n") + "\n" });
const SCRIPT_DIR = "SCRIPT_DIR=\"$(cd \"$(dirname \"${BASH_SOURCE[0]}\")\" && pwd)\"";
const CHECKOUT = "SCRIPT_CHECKOUT_ROOT=\"$(cd \"$(dirname \"${BASH_SOURCE[0]}\")/../..\" && pwd)\"";
// tests/lib/harness.sh's own shape: the library dir from ${BASH_SOURCE[0]%/*}.
const HARNESS = [
  "case \"${BASH_SOURCE[0]}\" in",
  "  */*) _HARNESS_LIB_DIR=\"${BASH_SOURCE[0]%/*}\" ;;",
  "  *)   _HARNESS_LIB_DIR=\".\" ;;",
  "esac",
  ". \"$_HARNESS_LIB_DIR/harness-detail.sh\"",
  "",
].join("\n");
const HARNESS_BASE = {
  ...sh(CHECKOUT, "source \"$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh\""),
  "tests/lib/harness.sh": HARNESS,
  "tests/lib/harness-detail.sh": "detail_hello() {\n  echo hello\n}\n",
};
const CHECKOUT_BASE = {
  ...sh(CHECKOUT, "source \"$SCRIPT_CHECKOUT_ROOT/tests/lib/helper.sh\""),
  "tests/lib/helper.sh": "helper_hello() {\n  echo hello\n}\n",
};
const FIXTURE_BASE = { ...sh(SCRIPT_DIR, "FIX=\"$SCRIPT_DIR/fixtures/a.txt\"", "cat \"$FIX\""),
  "tests/bin/fixtures/a.txt": "a\n" };

const INSIDE = [
  { name: "once-assigned-fixture-variable-read-by-cat", base: FIXTURE_BASE,
    change: { "tests/bin/fixtures/a.txt": "b\n" } },
  { name: "script-checkout-root-source-changed", base: CHECKOUT_BASE,
    change: { "tests/lib/helper.sh": "helper_hello() {\n  echo changed\n}\n" } },
  { name: "harness-lib-dir-source-changed", base: HARNESS_BASE,
    change: { "tests/lib/harness-detail.sh": "detail_hello() {\n  echo changed\n}\n" } },
  { name: "dirname-dollar-zero-shape", base: { ...sh("D=\"$(dirname \"$0\")\"", "cat \"$D/fixtures/z.txt\""),
    "tests/bin/fixtures/z.txt": "a\n" }, change: { "tests/bin/fixtures/z.txt": "b\n" } },
  { name: "bash-source-strip-shape", base: { ...sh("D=\"${BASH_SOURCE%/*}\"", "cat \"$D/fixtures/s.txt\""),
    "tests/bin/fixtures/s.txt": "a\n" }, change: { "tests/bin/fixtures/s.txt": "b\n" } },
  { name: "header-target-changed", base: sh("echo hi"), change: { "lib/target.sh": "echo changed\n" } },
  { name: "second-header-target-alone-changed",
    base: { [T]: "#!/usr/bin/env bash\n# Tests: lib/target.sh, lib/second.sh\necho hi\n", "lib/second.sh": "echo a\n" },
    change: { "lib/second.sh": "echo changed\n" } },
  // S4 assignment right-hand side: a value resolving to an existing repo file is a dependency however it is used.
  { name: "assigned-preload-used-through-node-options",
    base: { ...sh(CHECKOUT, "PRELOAD=\"$SCRIPT_CHECKOUT_ROOT/tests/lib/stub.js\"",
      "NODE_OPTIONS=\"--require \\\"$PRELOAD\\\"\"", "echo hi"), "tests/lib/stub.js": "module.exports = 1;\n" },
    change: { "tests/lib/stub.js": "module.exports = 2;\n" } },
  // A known dependency in the diff decides inside even with an undeterminable reason; the trace runs past
  // the off-allowlist command to reach the changed helper sourced after it.
  { name: "changed-dependency-wins-over-an-earlier-unlisted-command",
    base: { ...sh(CHECKOUT, "frobnicate-tool --go", "source \"$SCRIPT_CHECKOUT_ROOT/tests/lib/helper.sh\""),
      "tests/lib/helper.sh": "helper_hello() {\n  echo hello\n}\n" },
    change: { "tests/lib/helper.sh": "helper_hello() {\n  echo changed\n}\n" } },
];

const OUTSIDE = [
  { name: "static-fixture-unchanged", base: FIXTURE_BASE },
  // A value resolving to a directory (the checkout root) adds nothing, so the whole repo is not a dependency.
  { name: "checkout-root-assignment-alone-adds-no-repo", base: sh(CHECKOUT, "echo hi") },
  { name: "script-checkout-root-source-unchanged", base: CHECKOUT_BASE },
  { name: "harness-lib-dir-source-unchanged", base: HARNESS_BASE },
  { name: "mktemp-origin-reference-only",
    base: sh("TMP=\"$(mktemp -d)\"", "echo x > \"$TMP/out\"", "cat \"$TMP/out\"", "rm -rf \"$TMP\"") },
  // With a script argument the heredoc is that script's data, not inline code.
  { name: "heredoc-fed-to-a-script-argument-is-data",
    base: { ...sh(CHECKOUT, "bash \"$SCRIPT_CHECKOUT_ROOT/lib/a.sh\" <<'IN'", "payload", "IN"), "lib/a.sh": "cat\n" } },
  { name: "heredoc-after-an-option-value-and-a-script-is-data",
    base: { ...sh(CHECKOUT, "bash -o pipefail \"$SCRIPT_CHECKOUT_ROOT/lib/a.sh\" <<'IN'", "payload", "IN"),
      "lib/a.sh": "cat\n" } },
];

const UNDETERMINABLE = [
  { name: "cat-of-an-unassigned-variable", line: 3, reason: /cat|FIXTURE/, base: sh("cat \"$FIXTURE\"") },
  { name: "function-argument-in-a-bash-path", line: 6, reason: /bash|file/,
    base: sh(SCRIPT_DIR, "run_one() {", "  local file=\"$1\"", "  bash \"$SCRIPT_DIR/$file\"", "}", "run_one x.sh") },
  { name: "command-off-the-allowlist", line: 3, reason: /frobnicate-tool/, base: sh("frobnicate-tool --go") },
  { name: "find-without-a-path", line: 3, reason: /find/, base: sh("find -name x") },
  { name: "ls-without-a-path", line: 3, reason: /ls/, base: sh("ls") },
  { name: "grep-r-without-a-path", line: 3, reason: /grep/, base: sh("grep -r needle") },
  { name: "git-without-dash-C", line: 3, reason: /git/, base: sh("git status") },
  { name: "eval-of-a-string", line: 3, reason: /eval/, base: sh("eval \"echo hi\"") },
  { name: "python-interpreter", line: 3, reason: /python/, base: sh("python3 x.py") },
  { name: "claude-interpreter", line: 3, reason: /claude/, base: sh("claude -p hi") },
  { name: "absolute-path-node-inline-code", line: 3, reason: /node runs inline code/,
    base: sh("/usr/bin/node -e 'process.exit(0)'") },
  { name: "bash-combined-lc-flag", line: 3, reason: /bash runs inline code/, base: sh("bash -lc 'true'") },
  { name: "bash-combined-exc-flag", line: 3, reason: /bash runs inline code/, base: sh("bash -exc 'true'") },
  { name: "node-combined-pe-flag", line: 3, reason: /node runs inline code/, base: sh("node -pe '1'") },
  { name: "node-eval-equals-form", line: 3, reason: /node runs inline code/, base: sh("node --eval=1") },
  { name: "node-dash-reads-a-heredoc-script", line: 3, reason: /node runs inline code/,
    base: sh("node - <<'JS'", "process.exit(0);", "JS") },
  { name: "node-without-a-script-reads-a-heredoc", line: 3, reason: /node runs inline code/,
    base: sh("node <<'JS'", "process.exit(0);", "JS") },
  { name: "bash-dash-s-reads-a-heredoc-script", line: 3, reason: /bash runs inline code/,
    base: sh("bash -s one <<'IN'", "echo hi", "IN") },
  // An option's value is not the script argument, so the heredoc is still the script.
  { name: "bash-o-value-then-a-heredoc-script", line: 3, reason: /bash runs inline code/,
    base: sh("bash -o pipefail <<'IN'", "echo hi", "IN") },
  { name: "bash-combined-o-value-then-a-heredoc-script", line: 3, reason: /bash runs inline code/,
    base: sh("bash -euo pipefail <<'IN'", "echo hi", "IN") },
  { name: "node-require-value-then-a-heredoc-script", line: 3, reason: /node runs inline code/,
    base: sh("node -r ./stub.js <<'JS'", "process.exit(0);", "JS") },
];

// A relative read after a cd resolves against the cd target, whatever the written order.
const CD_ROOT = { ...sh(CHECKOUT, "cd \"$SCRIPT_CHECKOUT_ROOT/lib\"", "cat data.txt"), "lib/data.txt": "a\n" };
const CD_RELATIVE = { ...sh("cd lib", "cat data.txt"), "lib/data.txt": "a\n" };
const CD_AFTER_READ = { ...sh("read_data() {", "  cat data.txt", "}", "cd lib", "read_data"), "lib/data.txt": "a\n" };
const CD_IN_HELPER = {
  ...sh(SCRIPT_DIR, "read_data() {", "  cat data.txt", "}", ". \"$SCRIPT_DIR/enter.sh\"", "read_data"),
  "tests/bin/enter.sh": "cd lib\n",
  "lib/data.txt": "a\n",
};
const DATA_CHANGED = { "lib/data.txt": "b\n" };

const CD_INSIDE = [
  { name: "cd-to-a-checkout-root-subdir-then-cat", base: CD_ROOT, change: DATA_CHANGED },
  { name: "cd-to-a-relative-dir-then-cat", base: CD_RELATIVE, change: DATA_CHANGED },
  { name: "read-written-in-a-function-above-the-cd", base: CD_AFTER_READ, change: DATA_CHANGED },
  { name: "cd-in-a-helper-sourced-after-the-read-is-written", base: CD_IN_HELPER, change: DATA_CHANGED },
];

const CD_OUTSIDE = [
  { name: "cd-to-a-checkout-root-subdir-unchanged", base: CD_ROOT },
  { name: "cd-to-a-relative-dir-unchanged", base: CD_RELATIVE },
  { name: "read-written-in-a-function-above-the-cd-unchanged", base: CD_AFTER_READ },
  { name: "cd-in-a-sourced-helper-unchanged", base: CD_IN_HELPER },
  { name: "same-file-name-in-a-dir-never-entered", base: { ...CD_RELATIVE, "docs/data.txt": "a\n" },
    change: { "docs/data.txt": "b\n" } },
];

// A glob the shell expands depends on the files it matches; a quoted bare-name glob adds nothing.
const MAKE_TMP = "tmp=\"$(mktemp -d)\"";
const GLOB_FILES = { "lib/other.sh": "echo other\n", "lib/notes.txt": "a\n", "lib/sub/deep.sh": "echo deep\n" };
const ROOT_GLOB = { ...sh(CHECKOUT, MAKE_TMP, "cp \"$SCRIPT_CHECKOUT_ROOT\"/lib/*.sh \"$tmp\""), ...GLOB_FILES };
const RELATIVE_GLOB = { ...sh(MAKE_TMP, "cp lib/*.sh \"$tmp\""), ...GLOB_FILES };
const OTHER_CHANGED = { "lib/other.sh": "echo changed\n" };
const bareGlob = (word) => ({ ...sh(MAKE_TMP, "cd lib", `cp ${word} "$tmp"`), ...GLOB_FILES });

const GLOB_INSIDE = [
  { name: "root-var-dir-glob-match-changed", base: ROOT_GLOB, change: OTHER_CHANGED },
  { name: "relative-dir-glob-match-changed", base: RELATIVE_GLOB, change: OTHER_CHANGED },
  { name: "dir-glob-match-added-on-the-branch", base: ROOT_GLOB, change: { "lib/added.sh": "echo added\n" } },
  { name: "dir-glob-match-deleted-on-the-branch", base: ROOT_GLOB, change: { "lib/other.sh": null } },
  { name: "unquoted-bare-glob-match-in-the-cd-target-changed", base: bareGlob("*.sh"), change: OTHER_CHANGED },
];

const GLOB_OUTSIDE = [
  { name: "dir-glob-matches-unchanged", base: ROOT_GLOB },
  { name: "dir-glob-skips-another-extension", base: ROOT_GLOB, change: { "lib/notes.txt": "b\n" } },
  { name: "dir-glob-does-not-cross-a-directory", base: ROOT_GLOB, change: { "lib/sub/deep.sh": "echo changed\n" } },
  { name: "double-quoted-bare-glob-adds-no-dependency", base: bareGlob("\"*.sh\""), change: OTHER_CHANGED },
  { name: "single-quoted-bare-glob-adds-no-dependency", base: bareGlob("'*.sh'"), change: OTHER_CHANGED },
];

const all = (cases, want) => () => {
  for (const c of cases) checkCase({ test: T, want, ...c });
};

// Forms the parser must get past: the read written after (or inside) each one is still collected.
const READ = "cat lib/data.txt";
const PARSES = [
  { name: "for-in-on-one-line", src: `for x in a b; do ${READ}; done` },
  { name: "for-over-the-positionals", src: `for x; do ${READ}; done` },
  { name: "local-empty-array", src: `f() {\n  local -a x=()\n  ${READ}\n}` },
  { name: "declare-empty-associative-array", src: `declare -A x=()\n${READ}` },
  { name: "array-element-with-a-quoted-paren", src: `A=('expanduser("~')\n${READ}` },
  { name: "test-regex-hash-after-a-pipe", src: `[[ $1 =~ a|#b ]]\n${READ}` },
  { name: "test-regex-bracket-with-hash-and-pipe", src: `x=a\n[[ $x =~ ^[a]\\|[^|#[:space:]]+ ]]\n${READ}` },
  { name: "test-regex-single-pipe", src: `x=a\n[[ $x =~ a|b ]]\n${READ}` },
];

const parses = async (t) => {
  const { analyzeBash } = require(path.join(REPO, "bin", "workflow", "lib", "test-diff-scope", "syntax-bash"));
  for (const c of PARSES) {
    await t.test(c.name, () => {
      const { refs } = analyzeBash(`${c.src}\n`, T);
      assert.ok(refs.some((r) => r.v === "lib/data.txt"), "the read is collected");
    });
  }
};

const TREE = { "lib/target.sh": "echo target\n", "lib/data.txt": "a\n", "lib/b.sh": "echo b\n" };
const HEADER_ONLY = ["lib/target.sh", T];

const TRACED = [
  { name: "command-substitution-in-an-array-element", want: "lib/b.sh",
    lines: [CHECKOUT, "files=($(bash \"$SCRIPT_CHECKOUT_ROOT/lib/b.sh\"))"] },
  { name: "relative-read-after-cd-to-the-root", want: "lib/data.txt",
    lines: [CHECKOUT, "cd \"$SCRIPT_CHECKOUT_ROOT\"", READ] },
];

// Arguments that name no dependency: the trace ends with the test and its header target alone.
const NOT_TRACED = [
  { name: "repo-root-argument", lines: [CHECKOUT, "cat \"$SCRIPT_CHECKOUT_ROOT\""] },
  { name: "backslash-pattern-argument", lines: ["tr '\\\\' '/'"] },
  { name: "cygpath-of-a-dir", lines: [CHECKOUT, "D=\"$SCRIPT_CHECKOUT_ROOT/lib\"", "cygpath -m \"$D\""] },
];

const traced = async (t) => {
  for (const c of TRACED) {
    await t.test(c.name, () => {
      const deps = depsOf({ ...TREE, ...sh(...c.lines) }, T);
      assert.ok(deps.includes(c.want), `${c.want} in ${deps.join(" ")}`);
    });
  }
  for (const c of NOT_TRACED) {
    await t.test(c.name, () => assert.deepEqual(depsOf({ ...TREE, ...sh(...c.lines) }, T), HEADER_ONLY));
  }
};

// A search over the whole repo root must error; one below it, or a single-file read, must not.
const ROOT_VAR = "ROOT=\"$(cd \"$(dirname \"${BASH_SOURCE[0]}\")/../..\" && pwd)\"";
const ROOT_SEARCHES = [
  { name: "grep-r-over-the-root", cmd: "grep -r needle \"$ROOT\"", error: /grep over the repo root/ },
  { name: "grep-rnF-over-the-root-with-a-slash", cmd: "grep -rnF needle \"$ROOT/\"", error: /grep over the repo root/ },
  { name: "find-over-the-root", cmd: "find \"$ROOT\" -name '*.sh'", error: /find over the repo root/ },
  { name: "grep-r-below-the-root", cmd: "grep -r needle \"$ROOT/lib\"" },
  { name: "find-below-the-root", cmd: "find \"$ROOT/lib\" -name '*.sh'" },
  { name: "grep-of-one-file", cmd: "grep needle \"$ROOT/lib/data.txt\"" },
  { name: "cat-of-one-file", cmd: "cat \"$ROOT/lib/data.txt\"" },
];

const rootSearches = async (t) => {
  const { analyzeBash } = require(path.join(REPO, "bin", "workflow", "lib", "test-diff-scope", "syntax-bash"));
  for (const c of ROOT_SEARCHES) {
    await t.test(c.name, () => {
      const { errors } = analyzeBash(`${ROOT_VAR}\n${c.cmd}\n`, T);
      if (c.error) assert.match(errors.join("\n"), c.error);
      else assert.deepEqual(errors, []);
    });
  }
};

// A command that walks the whole repo tree, however the root is spelled, sees files the trace never lists, so an
// unrelated diff must not read as outside; the same walk below the root, or a non-recursive ls, stays outside.
const CD_TO_ROOT = "cd \"$SCRIPT_CHECKOUT_ROOT\"";
const ROOT_WALK = /over the repo root/;
const ROOT_WALKS = [
  { name: "cd-root-then-find-dot", base: sh(CHECKOUT, CD_TO_ROOT, "find . -name '*.sh'") },
  { name: "cd-root-then-grep-r-dot", base: sh(CHECKOUT, CD_TO_ROOT, "grep -r foo .") },
  { name: "find-two-levels-up", base: sh("find ../.. -name '*.sh'") },
  { name: "cp-r-of-the-root-dot", base: sh(CHECKOUT, MAKE_TMP, "cp -r \"$SCRIPT_CHECKOUT_ROOT/.\" \"$tmp\"") },
  { name: "ls-R-of-the-root", base: sh(CHECKOUT, "ls -R \"$SCRIPT_CHECKOUT_ROOT\"") },
].map((c) => ({ ...c, reason: ROOT_WALK }));
const BELOW_ROOT_WALKS = [
  { name: "ls-R-of-a-subdir", base: sh(CHECKOUT, "ls -R \"$SCRIPT_CHECKOUT_ROOT/lib\"") },
  { name: "ls-r-reverse-of-the-root-is-no-walk", base: sh(CHECKOUT, "ls -r \"$SCRIPT_CHECKOUT_ROOT\"") },
];

module.exports = {
  parses,
  traced,
  rootSearches,
  rootWalks: all(ROOT_WALKS, "undeterminable"),
  belowRootWalks: all(BELOW_ROOT_WALKS, "outside"),
  inside: all(INSIDE, "inside"),
  outside: all(OUTSIDE, "outside"),
  undeterminable: all(UNDETERMINABLE, "undeterminable"),
  cdInside: all(CD_INSIDE, "inside"),
  cdOutside: all(CD_OUTSIDE, "outside"),
  globInside: all(GLOB_INSIDE, "inside"),
  globOutside: all(GLOB_OUTSIDE, "outside"),
};

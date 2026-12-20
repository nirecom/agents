"use strict";
// Fixture helpers for feature-1452-prose-read-cli.js (#1452): bash and JS test bodies that read
// prompt/docs .md files (or only look as if they do), and one run of the prose-read CLI. This module
// holds no case markers. Every fixture body is a string literal, so the detector reads the operation
// names here as quoted text and never takes this file for a reader of prompts or docs.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const C = require("../../hooks/feature-3207-move-source-pool/common");

const { CHECKOUT, posix, sh } = C;
const CLI = path.join(CHECKOUT, "bin", "check-prose-read.sh");

// Line number of the i-th `pre` line of a sh() body: shebang, Tests, Tags and the helper load come first.
const SH_FIRST = 5;
const shBody = (lines) => sh("bin/foo.sh", [], { pre: lines });

// jsBody(lines) — a JS test body; the i-th line is at JS_FIRST + i.
const JS_HEAD = ['"use strict";', "// Tests: bin/foo.js", "// Tags: scope:common",
  'const fs = require("node:fs");', 'const path = require("node:path");'];
const JS_FIRST = JS_HEAD.length + 1;
const jsBody = (lines) => [...JS_HEAD, ...lines].join("\n") + "\n";

const TAILS = ["skills/write-tests/SKILL.md", "rules/test.md", "agents/test-reviewer.md",
  "docs/architecture/claude-code/case-marker-gate.md", "README.md"];

// OPS: [name, code, line(P)] — one bash read of the path expression P.
const OPS = [
  ["grep", "PROSE_TEXT_READ", (p) => "grep -q 'x' " + p],
  ["wc", "PROSE_LINE_COUNT", (p) => "wc -l " + p],
  ["awk", "PROSE_TEXT_READ", (p) => "awk 'NR == 1' " + p],
  ["sed", "PROSE_TEXT_READ", (p) => "sed -n '1,3p' " + p],
  ["cat", "PROSE_TEXT_READ", (p) => "cat " + p],
  ["head", "PROSE_TEXT_READ", (p) => "head -n 3 " + p],
  ["tail", "PROSE_TEXT_READ", (p) => "tail -n 3 " + p],
  ["redirect", "PROSE_TEXT_READ", (p) => "while read -r l; do :; done < " + p],
  ["subst", "PROSE_TEXT_READ", (p) => "t=$(< " + p + ")"],
  ["rg", "PROSE_TEXT_READ", (p) => "rg -q 'x' " + p],
  ["cut", "PROSE_TEXT_READ", (p) => "cut -c1-3 " + p],
  ["diff", "PROSE_TEXT_READ", (p) => "diff " + p + " /dev/null"],
  ["cmp", "PROSE_TEXT_READ", (p) => "cmp " + p + " /dev/null"],
];

// relExpr(t, i) — a relative literal: bare, `./`-prefixed or `../`-prefixed in turn.
const relExpr = (t, i) => [t, '"./' + t + '"', '"../' + t + '"'][i % 3];

// ROOTS: name -> { pre, expr(tail, i), tail(i) }. The ${...} forms are plain strings, never templates.
const ROOTS = {
  checkout: { pre: [], expr: (t) => '"$SCRIPT_CHECKOUT_ROOT/' + t + '"' },
  "dollar0-alias": { pre: ['HERE="$(cd "$(dirname "$0")/../.." && pwd)"'], expr: (t) => '"$HERE/' + t + '"' },
  "bash-source-alias": {
    pre: ['TOP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"'], expr: (t) => '"${TOP}/' + t + '"',
  },
  relative: { pre: [], expr: relExpr },
  "assigned-variable": {
    pre: ['DOC="$SCRIPT_CHECKOUT_ROOT/agents/test-reviewer.md"'], expr: () => '"$DOC"', tail: () => "agents/test-reviewer.md",
  },
};

// rootMatrix(name) — {body, expected: [{line, tail, code, op}]} for every op over one root.
function rootMatrix(name) {
  const r = ROOTS[name];
  const lines = [...r.pre];
  const expected = [];
  OPS.forEach(([op, code, mk], i) => {
    const tail = r.tail ? r.tail(i) : TAILS[i % TAILS.length];
    expected.push({ line: SH_FIRST + lines.length, tail, code, op });
    lines.push(mk(r.expr(tail, i)));
  });
  return { body: shBody(lines), expected };
}

// JS positives: [line, tail, code]. ROOT and SCRIPT_CHECKOUT_ROOT come from __dirname.
const JS_POS_PRE = [
  'const ROOT = path.resolve(__dirname, "..", "..");',
  'const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..");',
  'const { readFileSync } = require("node:fs");',
  'const P = path.join(ROOT, "README.md");',
];
const JS_POS = [
  ['const a = fs.readFileSync(path.join(ROOT, "skills", "write-tests", "SKILL.md"), "utf8");', "skills/write-tests/SKILL.md", "PROSE_TEXT_READ"],
  ['const b = fs.readFileSync(`${ROOT}/rules/test.md`, "utf8");', "rules/test.md", "PROSE_TEXT_READ"],
  ['const n = fs.readFileSync(path.join(ROOT, "agents/test-reviewer.md"), "utf8").split("\\n").length;', "agents/test-reviewer.md", "PROSE_LINE_COUNT"],
  ['const c = readFileSync(path.resolve(ROOT, "docs", "architecture", "claude-code", "case-marker-gate.md"), "utf8");', "docs/architecture/claude-code/case-marker-gate.md", "PROSE_TEXT_READ"],
  ['const d = fs.readFileSync(P, "utf8");', "README.md", "PROSE_TEXT_READ"],
  ['const e = fs.readFileSync(ROOT + "/skills/_shared/test-design.md", "utf8");', "skills/_shared/test-design.md", "PROSE_TEXT_READ"],
  ['fs.promises.readFile(path.join(SCRIPT_CHECKOUT_ROOT, "rules", "coding.md"), "utf8");', "rules/coding.md", "PROSE_TEXT_READ"],
  ['fs.createReadStream(path.join(ROOT, "agents", "code-writer.md"));', "agents/code-writer.md", "PROSE_TEXT_READ"],
  ['fs.readFile(path.join(ROOT, "rules", "docs.md"), () => {});', "rules/docs.md", "PROSE_TEXT_READ"],
];
function jsMatrix() {
  const lines = [...JS_POS_PRE];
  const expected = [];
  for (const [l, tail, code] of JS_POS) {
    expected.push({ line: JS_FIRST + lines.length, tail, code });
    lines.push(l);
  }
  return { body: jsBody(lines), expected };
}

// Bash negatives: name -> lines. None of them is a read of a prompt or doc.
const SH_NEG = {
  "mktemp-root": ['TMP="$(mktemp -d)"', 'grep -q x "$TMP/rules/test.md"', 'cat "$TMP/README.md"'],
  "tmp-alias": ['TMP="$(mktemp -d)"', 'REPO="$TMP"', 'cat "$REPO/skills/write-tests/SKILL.md"', 'wc -l "$REPO/rules/test.md"'],
  "spawn-args": ['bash "$SCRIPT_CHECKOUT_ROOT/bin/check-case-markers.sh" "$SCRIPT_CHECKOUT_ROOT/rules/test.md"',
    'node "$SCRIPT_CHECKOUT_ROOT/bin/x.js" "$SCRIPT_CHECKOUT_ROOT/agents/test-reviewer.md"'],
  copy: ['cp "$SCRIPT_CHECKOUT_ROOT/rules/test.md" "$HOME/x.md"'],
  "existence-check": ['[ -f "$SCRIPT_CHECKOUT_ROOT/rules/test.md" ] || exit 1', 'test -e "$SCRIPT_CHECKOUT_ROOT/README.md" || exit 1'],
  comment: ['# grep -q x "$SCRIPT_CHECKOUT_ROOT/rules/test.md"', 'echo ok # cat "$SCRIPT_CHECKOUT_ROOT/README.md"'],
  heredoc: ['W="$(mktemp -d)"', "cat <<'EOF' > \"$W/a.sh\"", 'grep -q x "$SCRIPT_CHECKOUT_ROOT/rules/test.md"', "EOF",
    'cat <<EOF > "$W/b.sh"', 'wc -l "$SCRIPT_CHECKOUT_ROOT/README.md"', "EOF"],
  "quoted-op": ['echo \'grep -q x "$SCRIPT_CHECKOUT_ROOT/rules/test.md"\'',
    'BODY="cat \\"\\$SCRIPT_CHECKOUT_ROOT/agents/test-reviewer.md\\""'],
  "non-target-path": ['grep -q x "$SCRIPT_CHECKOUT_ROOT/bin/foo.sh"', 'cat "$SCRIPT_CHECKOUT_ROOT/tests/fixtures/a.md"',
    'wc -l "$SCRIPT_CHECKOUT_ROOT/hooks/x.js"'],
};

// JS negatives: name -> lines, after JS_NEG_PRE.
const JS_NEG_PRE = ['const os = require("node:os");', 'const { spawnSync } = require("node:child_process");',
  'const ROOT = path.resolve(__dirname, "..", "..");', 'const dst = path.join(os.tmpdir(), "out.md");'];
const JS_NEG = {
  "tmp-root": ['const T = fs.mkdtempSync(path.join(os.tmpdir(), "x-"));', 'fs.readFileSync(path.join(T, "rules", "test.md"), "utf8");',
    'fs.readFileSync(path.join(os.tmpdir(), "README.md"), "utf8");'],
  "spawn-args": ['spawnSync("bash", [path.join(ROOT, "bin", "x.sh"), path.join(ROOT, "rules", "test.md")]);'],
  copy: ['fs.copyFileSync(path.join(ROOT, "rules", "test.md"), dst);', 'fs.cpSync(path.join(ROOT, "agents", "test-reviewer.md"), dst);'],
  "existence-check": ['fs.existsSync(path.join(ROOT, "rules", "test.md"));', 'fs.statSync(path.join(ROOT, "README.md"));'],
  "read-into-write": ['fs.writeFileSync(dst, fs.readFileSync(path.join(ROOT, "rules", "test.md")));',
    'fs.appendFileSync(dst, fs.readFileSync(path.join(ROOT, "README.md"), "utf8"));'],
  comment: ['// fs.readFileSync(path.join(ROOT, "rules", "test.md"));', '/* fs.readFileSync(path.join(ROOT, "README.md")); */'],
  "string-literal": ['const s = \'fs.readFileSync(path.join(ROOT, "rules", "test.md"))\';',
    'const t = `fs.readFileSync(path.join(ROOT, "README.md"))`;'],
  "non-target-path": ['fs.readFileSync(path.join(ROOT, "bin", "foo.sh"), "utf8");'],
};
const shNeg = (name) => shBody(SH_NEG[name]);
const jsNeg = (name) => jsBody([...JS_NEG_PRE, ...JS_NEG[name]]);
const allShNeg = () => Object.values(SH_NEG).flat();
const allJsNeg = () => [...JS_NEG_PRE, ...Object.values(JS_NEG).flat()];

// The HEAD-diff base lines and their variants (rules/test.md and README.md, both PROSE_TEXT_READ).
const L1 = 'grep -q x "$SCRIPT_CHECKOUT_ROOT/rules/test.md"';
const L1B = 'grep -c y "$SCRIPT_CHECKOUT_ROOT/rules/test.md"';
const L2 = 'cat "$SCRIPT_CHECKOUT_ROOT/README.md"';
const L3 = 'cat "$SCRIPT_CHECKOUT_ROOT/agents/test-reviewer.md"';
const LWC = 'wc -l "$SCRIPT_CHECKOUT_ROOT/rules/test.md"';

// run(args, o) — one CLI run (cwd o.cwd); highs/warns are the HIGH:/WARN: stdout lines.
function run(args, o = {}) {
  const r = spawnSync("bash", [posix(CLI), ...args], {
    cwd: o.cwd, encoding: "utf8", env: { ...process.env, ...(o.env || {}) }, timeout: 60000,
  });
  const stdout = r.stdout || "";
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim() !== "");
  return {
    rc: r.status, stdout, stderr: r.stderr || "", lines,
    highs: lines.filter((l) => l.startsWith("HIGH:")),
    warns: lines.filter((l) => l.startsWith("WARN:")),
    show: `rc=${r.status} stdout=[${stdout}] stderr=[${r.stderr}]`,
  };
}

// put(dir, name, body) — a fixture file in dir; its posix path.
function put(dir, name, body) {
  const abs = path.join(dir, name);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body);
  return posix(abs);
}

// expectHighs(r, rel, expected) — rc 1 and exactly one HIGH per expected row, at its line.
function expectHighs(r, rel, expected) {
  assert.strictEqual(r.rc, 1, r.show);
  assert.strictEqual(r.highs.length, expected.length, r.show);
  for (const e of expected) {
    const hit = r.highs.find((l) => l.includes(`${rel} line ${e.line}:`));
    assert.ok(hit, `a HIGH at ${rel} line ${e.line} (${e.op || e.tail}): ${r.show}`);
    assert.ok(hit.includes(e.tail), `line ${e.line} names ${e.tail}: ${hit}`);
    assert.ok(hit.endsWith(`code=${e.code}`), `line ${e.line} has code=${e.code}: ${hit}`);
  }
}

// expectClean(r) — rc 0 and no HIGH line.
function expectClean(r) {
  assert.strictEqual(r.rc, 0, r.show);
  assert.deepStrictEqual(r.highs, [], r.show);
}

module.exports = {
  ...C, CLI, SH_FIRST, JS_FIRST, shBody, jsBody, OPS, ROOTS, rootMatrix, jsMatrix, SH_NEG, JS_NEG, shNeg, jsNeg,
  allShNeg, allJsNeg, L1, L1B, L2, L3, LWC, run, put, expectHighs, expectClean,
};

"use strict";
// Tests: tests/lib/tl3-launch-scan.js
// Tags: TL2, tl3-support, model-routing, static-guard, launcher, node-test, scope:common, test-lang-exception:text-only
// Static guard (#3243 S6): every TL3 test launches `claude -p` through tl3_claude / spawnTl3 /
// spawnSyncTl3, so its model is pinned. Part (i) checks the detection rules of tests/lib/tl3-launch-scan.js
// on fixture text — the six launch shapes, argument order, multi-line arrays, the non-launches (messages,
// comments, --version probes, tl3_claude) and the four tl3-claude-direct marker combinations in bash and
// JS. Part (ii) runs `--violations` over the real tree and expects nothing; it reads files only, so it
// does not depend on RUN_TL3.
// TL3 gap: a launch built at run time (a command assembled in a variable) is invisible to a text scan;
// the RUN_TL3 run of TL3-harness-claude-model-pin.sh checks the model the helper really starts.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-launch-guard-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const ROOT = path.resolve(__dirname, "..", "..");
const SCAN = path.join(ROOT, "tests", "lib", "tl3-launch-scan.js");
function scan() {
  return require(SCAN);
}
// launchLines(text, kind) — the 1-based lines findLaunches reports for <text> ("sh" or "js").
function launchLines(text, kind) {
  return scan().findLaunches(text, kind).map((l) => l.line);
}
function violationLines(text, kind) {
  return scan().violationsOf(text, kind);
}
function cli(args) {
  const r = spawnSync(process.execPath, [SCAN, ...args], { cwd: TMP, encoding: "utf8", timeout: 60000 });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}

// Part (i) ------------------------------------------------------------------

caseBegin("detects-the-six-launch-shapes", "tests/lib/tl3-launch-scan.js");
test("the four bash wrapper shapes are launches", () => {
  const sh = [
    'run_with_timeout 180 claude -p "$PROMPT" --output-format json',
    'bash "$RUN_TO" 180 claude -p "$PROMPT"',
    '"$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 300 claude -p "$PROMPT"',
    '"$TIMEOUT" 180 claude -p "$PROMPT"',
    'run_with_timeout 180 env -u CLAUDECODE PATH="$MOCKBIN:$PATH" claude -p "$PROMPT"',
  ].join("\n");
  assert.deepStrictEqual(launchLines(sh, "sh"), [1, 2, 3, 4, 5]);
});
test("a JS spawnSync launch and a heredoc JS driver spawn are launches", () => {
  const js = 'const r = spawnSync("claude", ["-p", prompt, "--output-format", "json"], { env, encoding: "utf8" });';
  assert.deepStrictEqual(launchLines(js, "js"), [1]);
  const sh = ["node - \"$ARG\" <<'EOF'", "const { spawn } = require('child_process');",
    "const c = spawn('claude', ['-p', process.argv[2]], { shell: true });", "EOF"].join("\n");
  assert.deepStrictEqual(launchLines(sh, "sh"), [3]);
});
caseEnd();

caseBegin("detection-ignores-argument-order-and-line-breaks", "tests/lib/tl3-launch-scan.js");
test("bash: -p / --print anywhere after claude, and after a command separator", () => {
  const sh = ["claude --model haiku -p hi", "claude --output-format json -p hi", "claude --print hi",
    "echo start; claude -p hi", "true && claude -p hi", "x=$(claude -p hi)"].join("\n");
  assert.deepStrictEqual(launchLines(sh, "sh"), [1, 2, 3, 4, 5, 6]);
});
test("JS: -p anywhere in the array, including an array over several lines", () => {
  const js = ['spawnSync("claude", ["--model", "haiku", "-p"]);', "execFileSync('claude', [", "  '--output-format',",
    "  'json',", "  '-p',", "  prompt,", "]);", "spawn(`claude`, [\"--print\", x]);"].join("\n");
  assert.deepStrictEqual(launchLines(js, "js"), [1, 2, 8]);
});
caseEnd();

caseBegin("non-launches-are-not-detected", "tests/lib/tl3-launch-scan.js");
test("bash: messages, comments, --version probes, tl3_claude and other words are not launches", () => {
  const sh = ['fail "claude -p exited $rc"', "# claude -p is launched below", "command -v claude >/dev/null 2>&1 || exit 77",
    "claude --version", "tl3_claude -- -p hi", "tl3_claude --model sonnet -- -p hi", "claude-foo -p hi",
    "claude --version; echo -p", "echo 'claude -p'"].join("\n");
  assert.deepStrictEqual(launchLines(sh, "sh"), []);
});
test("JS: a --version probe, spawnTl3 and a string mention are not launches", () => {
  const js = ['spawnSync("claude", ["--version"]);', 'spawnSyncTl3(["-p", prompt], { encoding: "utf8" });',
    'spawnTl3(["-p", x]);', 'const msg = "spawnSync(claude, -p) failed";', '// spawnSync("claude", ["-p"])'].join("\n");
  assert.deepStrictEqual(launchLines(js, "js"), []);
});
caseEnd();

caseBegin("marker-needs-a-model-and-a-model-needs-the-marker", "tests/lib/tl3-launch-scan.js");
test("bash: the four marker / model combinations", () => {
  assert.deepStrictEqual(violationLines("run_with_timeout 180 claude --model haiku -p hi", "sh"), [1], "model without marker");
  assert.deepStrictEqual(violationLines("# tl3-claude-direct: probes the CLI itself\nrun_with_timeout 180 claude -p hi", "sh"), [2],
    "marker without model");
  assert.deepStrictEqual(violationLines("# tl3-claude-direct: probes the CLI itself\nrun_with_timeout 180 claude --model haiku -p hi", "sh"), [],
    "marker + --model");
  assert.deepStrictEqual(violationLines("run_with_timeout 180 env ANTHROPIC_MODEL=haiku claude -p hi # tl3-claude-direct: env form", "sh"), [],
    "marker + ANTHROPIC_MODEL=");
});
test("bash: a marker two lines above does not cover the launch", () => {
  assert.deepStrictEqual(violationLines("# tl3-claude-direct: too far\n\nclaude --model haiku -p hi", "sh"), [3]);
});
test("JS: the four marker / model combinations", () => {
  assert.deepStrictEqual(violationLines('spawnSync("claude", ["--model", "haiku", "-p"]);', "js"), [1], "model without marker");
  assert.deepStrictEqual(violationLines('// tl3-claude-direct: reason\nspawnSync("claude", ["-p", x]);', "js"), [2], "marker without model");
  assert.deepStrictEqual(violationLines('// tl3-claude-direct: reason\nspawnSync("claude", ["--model", "haiku", "-p", x]);', "js"), [],
    "marker + --model");
  assert.deepStrictEqual(violationLines('// tl3-claude-direct: reason\nspawnSync("claude", ["-p", x], { env: { ...process.env, ANTHROPIC_MODEL: "haiku" } });', "js"), [],
    "marker + ANTHROPIC_MODEL");
});
test("a marker without a reason does not count, in both languages", () => {
  assert.deepStrictEqual(violationLines("# tl3-claude-direct:\nrun_with_timeout 180 claude --model haiku -p hi", "sh"), [2]);
  assert.deepStrictEqual(violationLines("# tl3-claude-direct:   \nclaude --model haiku -p hi", "sh"), [2]);
  assert.deepStrictEqual(violationLines('// tl3-claude-direct:\nspawnSync("claude", ["--model", "haiku", "-p", x]);', "js"), [2]);
});
test("bash: a leading ANTHROPIC_MODEL= assignment with a reasoned marker is a pinned launch", () => {
  assert.deepStrictEqual(violationLines("# tl3-claude-direct: env prefix form\nANTHROPIC_MODEL=haiku claude -p hi", "sh"), []);
  assert.deepStrictEqual(violationLines("ANTHROPIC_MODEL=haiku claude -p hi", "sh"), [1], "prefix without marker");
});
test("bash: the second launch on one line is checked too", () => {
  const cases = [
    ["# tl3-claude-direct: r\nclaude --model haiku -p a; claude -p b", [2], "pinned then unpinned"],
    ["# tl3-claude-direct: r\nclaude -p a; claude --model haiku -p b", [2], "unpinned then pinned"],
    ["# tl3-claude-direct: r\nclaude --model haiku -p a; claude --model haiku -p b", [], "both pinned"],
  ];
  for (const [text, want, label] of cases) assert.deepStrictEqual(violationLines(text, "sh"), want, label);
  assert.deepStrictEqual(launchLines("claude --model haiku -p a; claude -p b", "sh"), [1, 1]);
});
test("an empty, undefined or null ANTHROPIC_MODEL pins nothing", () => {
  const cases = [
    ['// tl3-claude-direct: r\nspawnSync("claude", ["-p", x], { env: { ANTHROPIC_MODEL: undefined } });', "js"],
    ['// tl3-claude-direct: r\nspawnSync("claude", ["-p", x], { env: { ANTHROPIC_MODEL: null } });', "js"],
    ['// tl3-claude-direct: r\nspawnSync("claude", ["-p", x], { env: { ANTHROPIC_MODEL: "" } });', "js"],
    ["# tl3-claude-direct: r\nANTHROPIC_MODEL= claude -p hi", "sh"],
    ["# tl3-claude-direct: r\nANTHROPIC_MODEL=\"\" claude -p hi", "sh"],
  ];
  for (const [text, kind] of cases) assert.deepStrictEqual(violationLines(text, kind), [2], text);
});
test("JS: a launch written inside a string literal is not a launch", () => {
  const cases = [
    "const msg = 'spawnSync(\"claude\", [\"-p\"])';",
    'const msg = "execFile(\'claude\', [\'-p\', x])";',
    "const msg = `spawn(\"claude\", [\"--print\"])`;",
  ];
  for (const js of cases) assert.deepStrictEqual(launchLines(js, "js"), [], js);
  assert.deepStrictEqual(launchLines('log("x"); spawnSync("claude", ["-p", x]);', "js"), [1], "a launch after a string still counts");
});
test("an unmarked plain launch is a violation in both languages", () => {
  assert.deepStrictEqual(violationLines('"$TIMEOUT" 180 claude -p hi', "sh"), [1]);
  assert.deepStrictEqual(violationLines('spawnSync("claude", ["-p", x]);', "js"), [1]);
});
caseEnd();

caseBegin("scan-range-and-entry-mapping", "tests/lib/tl3-launch-scan.js");
test("tl3Files takes TL3- segments under tests/ (sh and js), not tests/lib, not other names", () => {
  const root = path.join(TMP, "range");
  const files = {
    "tests/hooks/TL3-a.sh": 'run_with_timeout 180 claude -p hi\n',
    "tests/hooks/TL3-b.js": 'spawnSync("claude", ["-p", x]);\n',
    "tests/x/TL3-foo/main.sh": 'bash "$RUN_TO" 180 claude -p hi\n',
    "tests/x/TL3-foo/helpers.sh": 'tl3_claude -- -p hi\n',
    "tests/x/TL3-foo.sh": '. "$(dirname "$0")/TL3-foo/main.sh"\n',
    "tests/lib/TL3-lib.sh": 'claude -p hi\n',
    "tests/hooks/feature-1-claude.sh": 'claude -p hi\n',
    "tests/hooks/TL3-c.md": 'claude -p hi\n',
    "bin/TL3-tool.sh": 'claude -p hi\n',
  };
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  const got = scan().tl3Files(root).map((p) => p.split(path.sep).join("/")).sort();
  assert.deepStrictEqual(got, ["tests/hooks/TL3-a.sh", "tests/hooks/TL3-b.js", "tests/x/TL3-foo.sh",
    "tests/x/TL3-foo/helpers.sh", "tests/x/TL3-foo/main.sh"]);
  const v = cli(["--violations", root]);
  assert.deepStrictEqual(v.out.trim().split(/\r?\n/).sort(),
    ["tests/hooks/TL3-a.sh:1", "tests/hooks/TL3-b.js:1", "tests/x/TL3-foo/main.sh:1"], `stderr: ${v.err}`);
  const e = cli(["--entries", root]);
  assert.deepStrictEqual(e.out.trim().split(/\r?\n/).sort(), ["tests/hooks/TL3-a.sh", "tests/hooks/TL3-b.js", "tests/x/TL3-foo.sh"]);
});
test("entryOf maps a file inside a TL3- directory to the sibling entry file", () => {
  assert.strictEqual(scan().entryOf("tests/x/TL3-foo/main.sh"), "tests/x/TL3-foo.sh");
  assert.strictEqual(scan().entryOf("tests/skills/TL3-bar/helpers.sh"), "tests/skills/TL3-bar.sh");
  assert.strictEqual(scan().entryOf("tests/hooks/TL3-a.sh"), "tests/hooks/TL3-a.sh");
  assert.strictEqual(scan().entryOf("tests/hooks/TL3-b.js"), "tests/hooks/TL3-b.js");
});
caseEnd();

// Part (ii) -----------------------------------------------------------------

caseBegin("real-tree-has-no-unpinned-tl3-launch", "tests/lib/tl3-launch-scan.js");
test("--violations over this checkout prints nothing", () => {
  const r = cli(["--violations", ROOT]);
  assert.strictEqual(r.rc, 0, `scan failed: ${r.err}`);
  assert.strictEqual(r.out.trim(), "", `unpinned TL3 launches (migrate to tl3_claude / spawnTl3 / spawnSyncTl3):\n${r.out}`);
});
caseEnd();

"use strict";
// Tests: tests/lib/tl3-launch-scan.js
// Tags: TL2, tl3-support, model-routing, static-guard, launcher, node-test, scope:common, test-lang-exception:text-only
// Static guard (#3243 S6, #3333): every test launches `claude -p` through tl3_claude / spawnTl3 /
// spawnSyncTl3; a direct launch is a violation and no marker permits it. Part (i) checks the detection
// rules of tests/lib/tl3-launch-scan.js on fixture text and fixture trees. Part (ii) runs `--violations`
// over the real tree and expects nothing; it reads files only, so it does not depend on RUN_TL3.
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
function cli(args, nodeArgs = []) {
  const r = spawnSync(process.execPath, [...nodeArgs, SCAN, ...args], { cwd: TMP, encoding: "utf8", timeout: 60000 });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}
const outLines = (r) => r.out.split(/\r?\n/).filter(Boolean).sort();
function writeTree(root, files) {
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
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
test("bash: prose about claude -p inside a heredoc is not a launch, and the command after it still is", () => {
  const sh = ["cat > \"$NOTE\" <<'EOF'", "claude -p hi", "Don't run claude -p here; it isn't pinned.", "EOF",
    "claude --version", "claude -p hi"].join("\n");
  assert.deepStrictEqual(launchLines(sh, "sh"), [6]);
});
caseEnd();

caseBegin("a-quote-inside-a-regex-literal-does-not-flip-the-scan", "tests/lib/tl3-launch-scan.js");
const LAUNCH = 'const r = spawnSync("claude", ["-p", x]);';
const QUOTED = "const m = 'spawnSync(\"claude\", [\"-p\"])';";
test("JS: a launch after a regex holding a quote is found, and a quoted mention after it is not", () => {
  const cases = [
    { name: "the feature-3166 shape", line: 'const e = (h) => /hooks\\/pre-bash-repo-ignore\\.js"/.test(String(h.command || ""));' },
    { name: "a double quote alone", line: 'x.replace(/"/g, "");' },
    { name: "a single quote", line: "x.split(/'/);" },
    { name: "a backtick", line: "const re = /`/;" },
    { name: "a slash and a quote in a character class", line: 'const re = /[/"]/;' },
    { name: "a regex after return", line: 'function f(s) { return /"/.test(s); }' },
    { name: "a division is not a regex", line: 'const q = a / b; const s = "x / y";' },
  ];
  for (const { name, line } of cases) {
    assert.deepStrictEqual(launchLines(`${line}\n${LAUNCH}`, "js"), [2], `${name}: the launch is found`);
    assert.deepStrictEqual(launchLines(`${line}\n${QUOTED}`, "js"), [], `${name}: the mention is not a launch`);
  }
});
caseEnd();

caseBegin("no-marker-or-model-permits-a-direct-launch", "tests/lib/tl3-launch-scan.js");
test("a direct launch is a violation with the retired tl3-claude-direct marker, a model, both or neither", () => {
  const cases = [
    { name: "sh, plain", kind: "sh", text: '"$TIMEOUT" 180 claude -p hi', want: [1] },
    { name: "sh, model", kind: "sh", text: "run_with_timeout 180 claude --model haiku -p hi", want: [1] },
    { name: "sh, marker", kind: "sh", text: "# tl3-claude-direct: probes the CLI\nclaude -p hi", want: [2] },
    { name: "sh, marker and model", kind: "sh", text: "# tl3-claude-direct: probes the CLI\nclaude --model haiku -p hi", want: [2] },
    { name: "sh, marker on the same line and env model", kind: "sh", text: "env ANTHROPIC_MODEL=haiku claude -p hi # tl3-claude-direct: env form", want: [1] },
    { name: "sh, two launches on one line", kind: "sh", text: "# tl3-claude-direct: r\nclaude --model haiku -p a; claude --model haiku -p b", want: [2] },
    { name: "js, plain", kind: "js", text: 'spawnSync("claude", ["-p", x]);', want: [1] },
    { name: "js, model", kind: "js", text: 'spawnSync("claude", ["--model", "haiku", "-p"]);', want: [1] },
    { name: "js, marker", kind: "js", text: '// tl3-claude-direct: r\nspawnSync("claude", ["-p", x]);', want: [2] },
    { name: "js, marker and model", kind: "js", text: '// tl3-claude-direct: r\nspawnSync("claude", ["--model", "haiku", "-p", x]);', want: [2] },
    { name: "js, marker and env model", kind: "js",
      text: '// tl3-claude-direct: r\nspawnSync("claude", ["-p", x], { env: { ...process.env, ANTHROPIC_MODEL: "haiku" } });', want: [2] },
    { name: "sh, through the helper", kind: "sh", text: "tl3_claude --model haiku -- -p hi", want: [] },
    { name: "js, through the helper", kind: "js", text: 'spawnSyncTl3(["-p", x], { encoding: "utf8" });', want: [] },
  ];
  for (const { name, kind, text, want } of cases) assert.deepStrictEqual(violationLines(text, kind), want, name);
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
caseEnd();

caseBegin("scan-range-and-entry-mapping", "tests/lib/tl3-launch-scan.js");
test("--violations covers every sh and js test, TL3 or not, except tests/lib and tests/_archive", () => {
  const root = writeTree(path.join(TMP, "range"), {
    "tests/hooks/TL3-a.sh": 'run_with_timeout 180 claude -p hi\n',
    "tests/hooks/TL3-b.js": 'spawnSync("claude", ["-p", x]);\n',
    "tests/x/TL3-foo/main.sh": 'bash "$RUN_TO" 180 claude -p hi\n',
    "tests/x/TL3-foo/helpers.sh": 'tl3_claude -- -p hi\n',
    "tests/x/TL3-foo.sh": '. "$(dirname "$0")/TL3-foo/main.sh"\n',
    "tests/lib/TL3-lib.sh": 'claude -p hi\n',
    "tests/_archive/hooks/TL3-old.sh": 'claude -p hi\n',
    "tests/hooks/feature-1-claude.sh": 'claude -p hi\n',
    "tests/hooks/feature-2-group/part.js": 'spawnSync("claude", ["-p", x]);\n',
    "tests/hooks/feature-3-version.sh": 'claude --version\n',
    "tests/hooks/TL3-c.md": 'claude -p hi\n',
    "bin/TL3-tool.sh": 'claude -p hi\n',
  });
  const v = cli(["--violations", root]);
  assert.deepStrictEqual(outLines(v), ["tests/hooks/TL3-a.sh:1", "tests/hooks/TL3-b.js:1", "tests/hooks/feature-1-claude.sh:1",
    "tests/hooks/feature-2-group/part.js:1", "tests/x/TL3-foo/main.sh:1"], `stderr: ${v.err}`);
  const e = cli(["--entries", root]);
  assert.deepStrictEqual(outLines(e).filter((l) => l.includes("/TL3-")),
    ["tests/hooks/TL3-a.sh", "tests/hooks/TL3-b.js", "tests/x/TL3-foo.sh"], `stderr: ${e.err}`);
});
test("a test file that cannot be read is listed as a violation, and the rest of the tree is still scanned", () => {
  const root = writeTree(path.join(TMP, "unreadable"), {
    "tests/hooks/feature-1-locked.sh": "echo hi\n",
    "tests/hooks/feature-2-open.sh": "claude -p hi\n",
  });
  const preload = path.join(TMP, "deny-read.js");
  fs.writeFileSync(preload, ['"use strict";', 'const fs = require("node:fs");', "const real = fs.readFileSync;",
    "fs.readFileSync = function (p, ...rest) {", '  if (!String(p).includes("feature-1-locked")) return real.call(this, p, ...rest);',
    '  throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });', "};"].join("\n"));
  const lines = outLines(cli(["--violations", root], ["--require", preload]));
  assert.ok(lines.some((l) => l.startsWith("tests/hooks/feature-1-locked.sh")), `the unreadable file is listed: ${lines}`);
  assert.ok(lines.includes("tests/hooks/feature-2-open.sh:1"), `the readable violation is listed: ${lines}`);
});
test("entryOf maps a file inside a TL3- directory to the sibling entry file", () => {
  assert.strictEqual(scan().entryOf("tests/x/TL3-foo/main.sh"), "tests/x/TL3-foo.sh");
  assert.strictEqual(scan().entryOf("tests/skills/TL3-bar/helpers.sh"), "tests/skills/TL3-bar.sh");
  assert.strictEqual(scan().entryOf("tests/hooks/TL3-a.sh"), "tests/hooks/TL3-a.sh");
  assert.strictEqual(scan().entryOf("tests/hooks/TL3-b.js"), "tests/hooks/TL3-b.js");
});
caseEnd();

// Part (ii) -----------------------------------------------------------------

caseBegin("real-tree-has-no-direct-launch","tests/lib/tl3-launch-scan.js");
test("--violations over this checkout prints nothing", () => {
  const r = cli(["--violations", ROOT]);
  assert.strictEqual(r.rc, 0, `scan failed: ${r.err}`);
  assert.strictEqual(r.out.trim(), "", `direct launches (migrate to tl3_claude / spawnTl3 / spawnSyncTl3):\n${r.out}`);
});
caseEnd();

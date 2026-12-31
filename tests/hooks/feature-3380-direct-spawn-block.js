"use strict";
// Tests: hooks/block-direct-session-spawn.js, settings.json
// Tags: TL2, scope:issue-specific, issue-3380, session-spawn, hook-guard, pre-tool-use, command-parsing
// #3380: the guard denies the model a background session started around the spawn commands (`claude --bg`, `pm-spawn`,
// a prompt `/pm-spawn` handed to another claude) and passes `wf-spawn`, other claude calls, mentions and what it
// cannot parse. The hook runs as a child on recorded tool input; no command of the tables is ever run.
// TL3 gap: that Claude Code applies the matcher to PowerShell and Monitor calls (manual check).
// Closest-to-action mitigation: the settings.json registration, event and matcher included, is read here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..");
const GUARD = path.join(SCRIPT_CHECKOUT_ROOT, "hooks", "block-direct-session-spawn.js");
const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "direct-spawn-3380-"));
after(() => { fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

function guard(stdin) {
  assert.ok(fs.existsSync(GUARD), "hooks/block-direct-session-spawn.js does not exist");
  const env = Object.assign({}, process.env, { CLAUDE_TRANSCRIPT_BASE_DIR: neutral });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [GUARD], { cwd: neutral, env, input: stdin, encoding: "utf8", timeout: 20000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
const denied = (j) => Boolean(j && (j.decision === "block" || (j.hookSpecificOutput || {}).permissionDecision === "deny"));
const call = (tool, toolInput) => guard(JSON.stringify({ session_id: "33800000-0000-4000-8000-000000000001", hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput }));

// [label, command, tool (default Bash)]
const DENY = [
  ["claude --bg", "claude --bg 'do it'"],
  ["claude --background", "claude --background 'do it'"],
  ["the option after others", "claude --model opus -n x --bg 'do it'"],
  ["pm-spawn", "pm-spawn ops tidy"],
  ["after &&", "cd /x && claude --bg hi"],
  ["after ; and in a pipe", "echo a; echo b | claude --bg"],
  ["behind an environment assignment", "FOO=1 claude --bg hi"],
  ["an absolute path", "/home/u/.local/bin/claude --bg hi"],
  ["a quoted Windows path with .exe", "\"C:/Users/u/.local/bin/claude.exe\" --bg hi"],
  ["claude.cmd", "claude.cmd --bg hi"],
  ["pm-spawn.ps1", "pm-spawn.ps1 ops", "PowerShell"],
  ["pm-spawn.cmd by path", "C:/Users/u/.local/bin/pm-spawn.cmd ops"],
  ["node with bin/pm-spawn", "node \"$AGENTS_MAIN_ROOT/bin/pm-spawn\" ops"],
  ["node with a relative bin/pm-spawn", "node ./bin/pm-spawn ops"],
  ["a /pm-spawn prompt for another claude", "claude '/pm-spawn ops tidy'"],
  ["a /pm-spawn prompt behind an option", "claude -p \"/pm-spawn ops\""],
  ["the second line of one command", "echo one\nclaude --bg hi"],
  ["the line after a heredoc", "cat <<'E'\ntext\nE\npm-spawn ops"],
  ["--bg over a line continuation", "claude --model opus \\\n  --bg hi"],
  ["PowerShell", "claude --bg hi", "PowerShell"],
  ["PowerShell: --bg over a backtick continuation", "claude --model opus `\n  --bg hi", "PowerShell"],
  ["Monitor", "claude --bg hi", "Monitor"],
  ["runInTerminal", "claude --bg hi", "runInTerminal"],
];
const PASS = [
  ["wf-spawn", "wf-spawn 3380"],
  ["wf-spawn through node", "node \"$AGENTS_MAIN_ROOT/bin/wf-spawn\" --local-llm 3380"],
  ["claude attach", "claude attach 0a1b2c3d"],
  ["claude agents and stop", "claude agents && claude stop 0a1b2c3d"],
  ["claude -p with another prompt", "claude -p 'say hi'"],
  ["claude -p with a prompt that mentions --bg", "claude -p 'what does --bg do'"],
  ["claude with a prompt that mentions /pm-spawn", "claude -p 'explain /pm-spawn'"],
  ["--bg of another command", "mytool --bg hi"],
  ["grep of the name", "grep -rn pm-spawn docs"],
  ["a file whose name holds the word", "cat bin/pm-spawn"],
  ["node with a test file of the name", "node tests/bin/pm-spawn-test.js"],
  ["a string", "echo 'claude --bg hi'"],
  ["the body of a heredoc", "cat <<'E'\nclaude --bg hi\npm-spawn ops\nE"],
  ["a line inside a quoted string", "git commit -m 'one\nclaude --bg hi\npm-spawn ops'"],
  ["a comment", "echo a # claude --bg"],
  ["a line that cannot be parsed", "echo \"unclosed"],
  ["PowerShell: an ordinary call", "Get-Content pm-spawn.txt", "PowerShell"],
];

caseBegin("direct-spawn-block-denies", "hooks/block-direct-session-spawn.js");
for (const [label, command, tool = "Bash"] of DENY) {
  test(`denied: ${label}`, () => {
    const j = call(tool, { command });
    assert.ok(denied(j), `passed: ${command}`);
    assert.strictEqual(j.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.match(j.reason || j.hookSpecificOutput.permissionDecisionReason, /(wf|pm)-spawn/);
  });
}
test("denied: the second element of runCommands", () => assert.ok(denied(call("runCommands", { commands: ["echo a", "claude --bg hi"] }))));
test("the name is matched in any letter case on Windows, and exactly elsewhere", () => {
  assert.strictEqual(denied(call("Bash", { command: "Claude.EXE --bg hi" })), process.platform === "win32");
});
caseEnd();

caseBegin("direct-spawn-block-passes", "hooks/block-direct-session-spawn.js");
for (const [label, command, tool = "Bash"] of PASS) {
  test(`passes: ${label}`, () => assert.ok(!denied(call(tool, { command })), command));
}
test("passes: runCommands with no such element", () => assert.ok(!denied(call("runCommands", { commands: ["echo claude", "--bg"] }))));
test("passes: input that holds no command", () => {
  for (const bad of ["", "{not json", "[]", JSON.stringify({ tool_name: "Bash" }), JSON.stringify({ tool_name: "Bash", tool_input: { command: 7 } })]) {
    assert.ok(!denied(guard(bad)), bad);
  }
});
caseEnd();

caseBegin("direct-spawn-block-registered", "settings.json");
test("settings.json runs the guard on PreToolUse for every tool that runs a command, once", () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(SCRIPT_CHECKOUT_ROOT, "settings.json"), "utf8"));
  const where = Object.entries(hooks).flatMap(([event, list]) => list.flatMap((e) => (e.hooks || [])
    .filter((h) => String(h.command).includes("block-direct-session-spawn.js")).map((h) => ({ event, matcher: e.matcher, command: h.command }))));
  assert.deepStrictEqual(where, [{ event: "PreToolUse", matcher: "Bash|runInTerminal|runCommands|PowerShell|Monitor", command: "node \"$AGENTS_MAIN_ROOT/hooks/block-direct-session-spawn.js\"" }]);
});
caseEnd();

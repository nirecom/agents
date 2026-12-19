"use strict";
// Tests: hooks/lib/tool-command-text.js, settings.json
// Tags: TL2, sentinel, powershell, monitor, workflow-gate, settings, matcher, closed-world, mutation-probe, scope:issue-specific, pwsh-not-required
// #3262: SHELL_TOOL_NAMES is the one list of tools that run a shell command line (the command tools plus
// PowerShell and Monitor). workflow-gate's PreToolUse matcher must cover every name in it, else the host never
// fires the gate for that tool and a sentinel echoed through it is not refused. Every tool token any matcher
// names is classified as shell or non-shell, so a new shell tool cannot appear in settings.json unlisted.
// TL3 gap: whether the host really fires the gate for PowerShell is in tests/hooks/TL3-hook-powershell-sentinel-refusal.js.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const ROOT = path.resolve(__dirname, "..", "..");
const TCT = require(path.join(ROOT, "hooks", "lib", "tool-command-text.js"));
const SETTINGS = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const EXPECTED_SHELL = ["Bash", "runInTerminal", "runCommands", "PowerShell", "Monitor"];
// Every non-shell tool token a hook matcher may name; `mcp__` tokens are non-shell by prefix.
const NON_SHELL = ["AskUserQuestion", "Read", "Grep", "Glob", "Edit", "Write", "MultiEdit", "editFiles", "NotebookEdit",
  "Skill", "SendUserFile", "Agent", "Task", "WebFetch", "EnterWorktree", "ExitWorktree", "ListAgents"];
const EVENTS = ["PreToolUse", "PostToolUse", "PostToolUseFailure"];

function shellNames() {
  assert.ok(Array.isArray(TCT.SHELL_TOOL_NAMES), "tool-command-text.js must export SHELL_TOOL_NAMES (not implemented yet?)");
  return TCT.SHELL_TOOL_NAMES;
}
// covers(matcher, name) — the host's reading: the matcher is an anchored alternation of tool names.
const covers = (matcher, name) => new RegExp(`^(?:${matcher})$`).test(name);
function gateMatcher(settings) {
  const rows = (settings.hooks.PreToolUse || []).filter((e) => (e.hooks || []).some((h) => /hooks\/workflow-gate\.js"?$/.test(String(h.command))));
  assert.strictEqual(rows.length, 1, "exactly one PreToolUse entry runs workflow-gate.js");
  return String(rows[0].matcher);
}
function uncovered(settings, names) { const m = gateMatcher(settings); return names.filter((n) => !covers(m, n)); }

caseBegin("shell-tool-names-contents", "hooks/lib/tool-command-text.js");
test("SHELL_TOOL_NAMES is the frozen command-tool list plus PowerShell and Monitor; COMMAND_TOOL_NAMES is unchanged", () => {
  const names = shellNames();
  assert.deepStrictEqual([...names], EXPECTED_SHELL);
  assert.ok(Object.isFrozen(names), "SHELL_TOOL_NAMES is frozen");
  for (const n of TCT.COMMAND_TOOL_NAMES) assert.ok(names.includes(n), `superset of COMMAND_TOOL_NAMES: ${n}`);
  assert.deepStrictEqual([...TCT.COMMAND_TOOL_NAMES], ["Bash", "runInTerminal", "runCommands"], "COMMAND_TOOL_NAMES unchanged");
});
caseEnd();

caseBegin("is-shell-tool-table", "hooks/lib/tool-command-text.js");
test("isShellTool accepts exactly the listed names", () => {
  assert.strictEqual(typeof TCT.isShellTool, "function", "tool-command-text.js must export isShellTool (not implemented yet?)");
  for (const n of EXPECTED_SHELL) assert.strictEqual(TCT.isShellTool(n), true, n);
  for (const n of ["bash", "powershell", "", undefined, null, 42, "PowerShellX", "Bash|PowerShell", "Read", "Edit", "mcp__x__Bash"]) {
    assert.strictEqual(TCT.isShellTool(n), false, String(n));
  }
});
caseEnd();

caseBegin("gate-matcher-covers-shell-tools", "settings.json");
test("workflow-gate's PreToolUse matcher covers every SHELL_TOOL_NAMES entry", () => {
  assert.deepStrictEqual(uncovered(SETTINGS, shellNames()), [], "shell tools workflow-gate never sees");
});
caseEnd();

caseBegin("gate-matcher-mutation-probe", "settings.json");
test("mutation probe: dropping any shell name from the matcher copy is detected", () => {
  const names = shellNames();
  for (const n of names) {
    const copy = JSON.parse(JSON.stringify(SETTINGS));
    const row = copy.hooks.PreToolUse.find((e) => (e.hooks || []).some((h) => /hooks\/workflow-gate\.js"?$/.test(String(h.command))));
    row.matcher = String(row.matcher).split("|").filter((t) => t !== n).join("|");
    assert.deepStrictEqual(uncovered(copy, names), [n], `the check catches a matcher without ${n}`);
  }
});
caseEnd();

// tokensOf(settings) -> Set of every tool token named by a matcher on the tool events.
function tokensOf(settings) {
  const out = new Set();
  for (const ev of EVENTS) {
    for (const e of settings.hooks[ev] || []) for (const t of String(e.matcher || "").split("|")) if (t) out.add(t);
  }
  return out;
}
function unclassified(tokens, shell) {
  return [...tokens].filter((t) => !shell.includes(t) && !NON_SHELL.includes(t) && !t.startsWith("mcp__"));
}

caseBegin("matcher-tokens-closed-world", "settings.json");
test("every matcher token is classified shell or non-shell, and the two lists do not overlap", () => {
  const shell = shellNames();
  assert.deepStrictEqual(shell.filter((n) => NON_SHELL.includes(n)), [], "shell and non-shell lists overlap");
  assert.deepStrictEqual(unclassified(tokensOf(SETTINGS), shell), [], "a matcher names a tool in neither list");
  // Probe: an unknown tool token added to a matcher is reported.
  const copy = JSON.parse(JSON.stringify(SETTINGS));
  copy.hooks.PreToolUse[0].matcher = `${copy.hooks.PreToolUse[0].matcher}|NewShellTool`;
  assert.deepStrictEqual(unclassified(tokensOf(copy), shell), ["NewShellTool"]);
});
caseEnd();

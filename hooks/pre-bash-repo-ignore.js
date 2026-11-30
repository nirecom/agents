#!/usr/bin/env node
"use strict";
// PreToolUse Bash backstop (#3166): registers the in-repo worktree base in every repo the command
// can touch before it runs. Prints nothing and always exits 0, so it never blocks a command.

function main() {
  const { readHookInput } = require("./lib/read-stdin");
  const r = readHookInput();
  if (r.kind !== "ok" || r.input === null || typeof r.input !== "object") return;
  const toolInput = r.input.tool_input || {};
  const cwd = typeof r.input.cwd === "string" && r.input.cwd !== "" ? r.input.cwd : process.cwd();
  const { reposOfCommand } = require("./lib/repo-ignore/command-repos");
  const { ensureRepo } = require("./lib/repo-ignore/exclude");
  for (const dir of reposOfCommand(typeof toolInput.command === "string" ? toolInput.command : "", cwd)) {
    try {
      ensureRepo(dir, { allowGit: false });
    } catch (_e) { /* fail-open per repo */ }
  }
}

try {
  main();
} catch (_e) { /* fail-open */ }
process.exit(0);

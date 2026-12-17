#!/usr/bin/env node
"use strict";
// write-tests Completion (#3275): prints the stage and write_tests advance lines as RUN= lines.
// The order is load-bearing: the evidence gate is fail-closed, so an unstaged tests/ makes the
// advance reject the completion. The advance carries no leading cd: the CLI resolves the evidence
// repo from the Bash process's own CWD (resolveTrustedRepoDir() in
// hooks/workflow-state/record-step-verdict.js), so a cd to the main worktree is rejected fail-closed.
// Stages nothing itself. Usage: completion-driver.js (no arguments)
const { formatContract, formatRunLine, RUN_LINES_RULE } = require("../../../bin/workflow/lib/directive-output");

const RUN = ["git add tests/", 'node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step write_tests --complete --next'];

function render() {
  const hint = RUN_LINES_RULE + " Run both from the linked worktree CWD and never prefix them with cd. Then follow the ACTION / NEXT_SKILL / NEXT_HINT the second line returns.";
  return formatContract({ action: "run", hint, reason: "write-tests-completion", extraLines: RUN.map((c) => formatRunLine(c).trimEnd()) });
}

if (require.main === module) {
  if (process.argv.length > 2) {
    process.stderr.write("completion-driver.js: takes no arguments\n");
    process.exit(2);
  }
  process.stdout.write(render());
}

module.exports = { render };

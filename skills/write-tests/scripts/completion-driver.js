#!/usr/bin/env node
"use strict";
// write-tests Completion (#3275): prints the stage and write_tests advance lines as RUN= lines.
// The order is load-bearing: the evidence gate is fail-closed, so an unstaged tests/ makes the
// advance reject the completion. The advance carries no leading cd: the CLI resolves the evidence
// repo from the Bash process's own CWD (resolveTrustedRepoDir() in
// hooks/workflow-state/record-step-verdict.js), so a cd to the main worktree is rejected fail-closed.
// #3267: the review-tests gate runs first; a settled HIGH the user has not accepted, a blocked gate
// or an unresolved worktree prints no RUN line. Stages nothing itself.
// Usage: completion-driver.js --session <sid>
const { formatContract, formatLines, formatRunLine, RUN_LINES_RULE, withMeaning } = require("../../../bin/workflow/lib/directive-output");
const { parseFlags, isSession } = require("../../../bin/workflow/lib/directive-args");
const { gate } = require("../../review-tests/scripts/gate");

const RUN = ["git add tests/", 'node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step write_tests --complete --next'];
const ASK_ID = "write-tests.gate-high";

// gateFacts(text) -> {action, reason, high: [HIGH= values]} of the gate's directive.
function gateFacts(text) {
  const f = { action: "", reason: "", high: [] };
  for (const line of String(text).replace(/\r/g, "").split("\n")) {
    if (line.startsWith("ACTION=") && !f.action) f.action = line.slice(7);
    else if (line.startsWith("REASON=") && !f.reason) f.reason = line.slice(7).replace(/^'|'$/g, "");
    else if (line.startsWith("HIGH=")) f.high.push(line.slice(5));
  }
  return f;
}

function render(session) {
  const g = gateFacts(gate(session));
  if (g.action === "blocked" || g.reason === "worktree-unresolvable") {
    const why = g.action === "blocked" ? "the review-tests gate halted (" + g.reason + ")" : "no linked worktree resolved, so the review-tests gate ran no check";
    return formatContract({ action: "blocked", reason: "write-tests-gate-" + (g.action === "blocked" ? "blocked" : "unresolved"),
      hint: withMeaning("blocked", "Do not stage or advance: " + why + ". Fix it, then rerun this driver.") });
  }
  if (g.high.length > 0) {
    const hint = "The review-tests gate found settled HIGH rows; stage nothing and do not advance. Ask the user per HIGH row: fix the test, or accept the gap with " +
      "node \"$AGENTS_MAIN_ROOT/skills/review-tests/scripts/gate.js\" --session " + session + " --accept-gap <kind> \"<row>\" --reason \"<why>\" (kind and row exactly as the HIGH line prints them; the accept lapses once the file content, working tree or stage, changes). Then rerun this driver.";
    return formatLines([["ACTION", "ask_user"], ["ASK_ID", ASK_ID], ["NEXT_HINT", "'" + hint.replace(/'/g, "’") + "'"], ["REASON", "'write-tests-gate-high'"]]) +
      g.high.map((h) => "HIGH=" + h + "\n").join("");
  }
  const hint = RUN_LINES_RULE + " Run both from the linked worktree CWD and never prefix them with cd. Then follow the ACTION / NEXT_SKILL / NEXT_HINT the second line returns.";
  return formatContract({ action: "run", hint, reason: "write-tests-completion", extraLines: RUN.map((c) => formatRunLine(c).trimEnd()) });
}

if (require.main === module) {
  const o = parseFlags(process.argv.slice(2), { valued: { "--session": "session" }, bool: {} });
  if (!o || !isSession(o.session)) {
    process.stderr.write("usage: completion-driver.js --session <sid>  (sid: [A-Za-z0-9][A-Za-z0-9._-]*)\n");
    process.exit(2);
  }
  process.stdout.write(render(o.session));
}

module.exports = { render, gateFacts };

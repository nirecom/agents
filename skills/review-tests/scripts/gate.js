#!/usr/bin/env node
"use strict";
// review-tests gate (#3275): resolves the session and the linked worktree, then runs the
// deterministic checks on the staged tests — the missed append target, case markers, heavy
// tests and language coverage — and prints settled HIGH rows apart from rows that need judgement.
// Usage: gate.js [--session <sid>]   (run from the linked worktree's CWD)
// Exit: 0 with a directive on stdout (blocked included), 2 on a usage error.
const { parseFlags, isSession } = require("../../../bin/workflow/lib/directive-args");
const classify = require("./gate/classify");
const { formatGate, formatHalt, formatUnresolved } = require("./gate/format");
const run = require("./gate/run");

function gate(given) {
  const s = run.resolveSession(given);
  if (s.halt) return formatHalt(...s.halt);
  const w = run.resolveWorktree(s.session);
  if (w.halt) return formatHalt(...w.halt);
  const cwd = w.worktree || process.cwd();
  const a = run.addedTests(cwd);
  if (a.halt) return formatHalt(...a.halt);
  if (a.unresolved || w.unresolved) return formatUnresolved(w.worktree, s.session);
  const steps = {
    append: run.appendRows(a.added, w.worktree, cwd),
    markers: run.caseMarkers(a.added, cwd),
    heavy: run.heavyTests(w.worktree, cwd),
    coverage: run.languageCoverage(cwd),
  };
  for (const k of Object.keys(steps)) if (steps[k].halt) return formatHalt(...steps[k].halt);
  return formatGate({
    worktree: w.worktree,
    session: s.session,
    append: classify.classifyAppendRows(steps.append.out, { tagsOf: run.tagsReader(cwd) }),
    markers: classify.classifyMarkers(steps.markers.out),
    heavy: classify.classifyHeavy(steps.heavy.out),
    coverage: classify.classifyCoverage(steps.coverage.out),
  });
}

function main(argv) {
  const o = parseFlags(argv, { valued: { "--session": "session" }, bool: {} });
  if (!o || (o.session !== undefined && !isSession(o.session))) {
    process.stderr.write("usage: gate.js [--session <sid>]  (sid: [A-Za-z0-9][A-Za-z0-9._-]*)\n");
    return 2;
  }
  process.stdout.write(gate(o.session));
  return 0;
}

module.exports = Object.assign({ formatGate }, classify);
if (require.main === module) process.exitCode = main(process.argv.slice(2));

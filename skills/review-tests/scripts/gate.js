#!/usr/bin/env node
"use strict";
// review-tests gate (#3275): resolves the session and the linked worktree, then runs the
// deterministic checks on the staged tests — the missed append target, case markers, heavy
// tests and language coverage — and prints settled HIGH rows apart from rows that need judgement.
// Usage: gate.js [--session <sid>]   (run from the linked worktree's CWD)
//        gate.js [--session <sid>] --accept-gap <kind> <row> --reason <text>   (records a user-accepted HIGH)
// Exit: 0 with a directive on stdout (blocked included), 2 on a usage error, 1 when an accept has no session.
const { parseFlags, isSession } = require("../../../bin/workflow/lib/directive-args");
const accepted = require("./gate/accepted-gaps");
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
  const r = {
    append: classify.classifyAppendRows(steps.append.out, { tagsOf: run.tagsReader(cwd) }),
    markers: classify.classifyMarkers(steps.markers.out),
    heavy: classify.classifyHeavy(steps.heavy.out),
    coverage: classify.classifyCoverage(steps.coverage.out),
  };
  let keys;
  try { keys = accepted.acceptedKeys(s.session); } catch (e) {
    return formatHalt("accepted-gaps-unreadable", e.message);
  }
  const d = accepted.demoteAccepted([r.append.high, r.markers.high, r.heavy.high, r.coverage.high], keys);
  [r.append.high, r.markers.high, r.heavy.high, r.coverage.high] = d.kept;
  return formatGate(Object.assign({ worktree: w.worktree, session: s.session, accepted: d.accepted }, r));
}

// acceptGap(given, kind, row, reason) -> exit code; records one accepted HIGH for the session.
function acceptGap(given, kind, row, reason) {
  const s = run.resolveSession(given);
  if (s.halt || !s.session) {
    process.stderr.write("gate.js: --accept-gap needs a resolvable session" + (s.halt ? ": " + s.halt[1] : "") + "\n");
    return 1;
  }
  accepted.recordAccepted(s.session, kind, row, reason);
  return 0;
}

const USAGE = "usage: gate.js [--session <sid>] [--accept-gap <kind> <row> --reason <text>]  (sid: [A-Za-z0-9][A-Za-z0-9._-]*)\n";

function main(argv) {
  const args = argv.slice();
  const at = args.indexOf("--accept-gap");
  const gap = at === -1 ? null : args.splice(at, 3).slice(1);
  const o = parseFlags(args, { valued: { "--session": "session", "--reason": "reason" }, bool: {} });
  const bad = !o || (o.session !== undefined && !isSession(o.session)) ||
    (gap ? gap.length !== 2 || !gap[0] || !gap[1] || !o.reason : o.reason !== undefined);
  if (bad) {
    process.stderr.write(USAGE);
    return 2;
  }
  if (gap) return acceptGap(o.session, gap[0], gap[1], o.reason);
  process.stdout.write(gate(o.session));
  return 0;
}

module.exports = Object.assign({ gate, formatGate }, classify);
if (require.main === module) process.exitCode = main(process.argv.slice(2));

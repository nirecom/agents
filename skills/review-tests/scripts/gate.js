#!/usr/bin/env node
"use strict";
// review-tests gate (#3275): resolves the session and the linked worktree, then runs the
// deterministic checks on the staged tests — the missed append target, case markers, heavy
// tests and language coverage — and prints settled HIGH rows apart from rows that need judgement.
// The CLI run replaces the session's HIGH snapshot (#3313), which an accepted review carries to the ledger.
// Usage: gate.js [--session <sid>]   (run from the linked worktree's CWD)
//        gate.js [--session <sid>] --accept-gap <kind> <row> --reason <text>   (records a user-accepted HIGH)
// Exit: 0 with a directive on stdout (blocked included), 2 on a usage error, 1 when an accept has no
// session or its row has no verifiable key and content OID (nothing is written then).
const { parseFlags, isSession } = require("../../../bin/workflow/lib/directive-args");
const accepted = require("./gate/accepted-gaps");
const classify = require("./gate/classify");
const { formatGate, formatHalt, formatUnresolved } = require("./gate/format");
const run = require("./gate/run");

// evaluate(session) -> {text} on a halt or an unresolved worktree, else {text, lists, root}.
function evaluate(session) {
  const w = run.resolveWorktree(session);
  if (w.halt) return { text: formatHalt(...w.halt) };
  const cwd = w.worktree || process.cwd();
  const a = run.addedTests(cwd);
  if (a.halt) return { text: formatHalt(...a.halt) };
  if (a.unresolved || w.unresolved) return { text: formatUnresolved(w.worktree, session) };
  const steps = {
    append: run.appendRows(a.added, w.worktree, cwd),
    markers: run.caseMarkers(a.added, cwd),
    heavy: run.heavyTests(w.worktree, cwd),
    coverage: run.languageCoverage(cwd),
  };
  for (const k of Object.keys(steps)) if (steps[k].halt) return { text: formatHalt(...steps[k].halt) };
  const r = {
    append: classify.classifyAppendRows(steps.append.out, { tagsOf: run.tagsReader(cwd) }),
    markers: classify.classifyMarkers(steps.markers.out),
    heavy: classify.classifyHeavy(steps.heavy.out),
    coverage: classify.classifyCoverage(steps.coverage.out),
  };
  let ledger;
  try { ledger = accepted.readLedger(session); } catch (e) {
    return { text: formatHalt("accepted-gaps-unreadable", e.message) };
  }
  const d = accepted.demoteAccepted([r.append.high, r.markers.high, r.heavy.high, r.coverage.high], ledger, cwd);
  [r.append.high, r.markers.high, r.heavy.high, r.coverage.high] = d.kept;
  return { text: formatGate(Object.assign({ worktree: w.worktree, session, accepted: d.accepted }, r)), lists: d.kept, root: cwd };
}

// gate(given, opts) -> directive text; opts.snapshot (CLI only) replaces the session's HIGH snapshot.
function gate(given, opts) {
  const s = run.resolveSession(given);
  if (s.halt) return formatHalt(...s.halt);
  const res = evaluate(s.session);
  if (opts && opts.snapshot) {
    accepted.replaceSnapshot(s.session, res.root || process.cwd(), res.lists ? accepted.snapshotOf(res.lists, res.root) : []);
  }
  return res.text;
}

// acceptGap(given, kind, row, reason) -> exit code; records one accepted HIGH bound to its content OID.
function acceptGap(given, kind, row, reason) {
  const s = run.resolveSession(given);
  if (s.halt || !s.session) {
    process.stderr.write("gate.js: --accept-gap needs a resolvable session" + (s.halt ? ": " + s.halt[1] : "") + "\n");
    return 1;
  }
  const w = run.resolveWorktree(s.session);
  if (w.halt || w.unresolved) {
    process.stderr.write("gate.js: --accept-gap needs a resolvable worktree" + (w.halt ? ": " + w.halt[1] : "") + "\n");
    return 1;
  }
  if (!accepted.recordAccepted(s.session, kind, row, reason, w.worktree || process.cwd())) {
    process.stderr.write("gate.js: --accept-gap recorded nothing — no key or content OID for this row (unknown row shape, missing file, or no git index)\n");
    return 1;
  }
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
  process.stdout.write(gate(o.session, { snapshot: true }));
  return 0;
}

module.exports = Object.assign({ gate, formatGate }, classify);
if (require.main === module) process.exitCode = main(process.argv.slice(2));

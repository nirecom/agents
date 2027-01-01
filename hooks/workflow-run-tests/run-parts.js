"use strict";
// hooks/workflow-run-tests/run-parts.js — partial reruns merged into one run_tests verdict (#2688 T7).
// run_tests.run_parts lists the runs since the last full run, whatever input_version each had: the
// value is recorded, never judged (#3115). A selection the run's own evidence cannot prove is
// "unknown" (#3063). What the parts leave open, and the one element that is no run: part-merge.js.

const { parse,resolveEffectiveSegment } = require("../lib/command-ir");
const { computeInputVersion } = require("../lib/diff-fingerprint");
const { normalizeCwd } = require("../lib/path-normalize");
const { isTestFileGone } = require("../lib/test-file-gone");
const { isSkippedList, isUnrunnableList } = require("../lib/test-result-lists");
const { readState } = require("../workflow-state");
const { normalizeTestPath } = require("./failing-list");
const { hitTestId } = require("./hit-summary");
const { isRebuild, nextSeq, closeUnrun, openState, mergeParts, foldParts } = require("./part-merge");

const RUN_ALL_SUFFIX = "tests/run-all.sh";
const SHELL_EXPANSION_RE = /[$`*?[\]{}~]/;
const RESULT_LINE_RES = [
  /^PASS: (.+)$/, /^SKIP: (.+)$/, /^FAIL: (.+) \(exit -?\d+\)$/, /^UNRUNNABLE: (.+) \(missing: [^)]*\)$/,
];

// The tokens after tests/run-all.sh in the one segment that runs it; null when there is not
// exactly one such position or a token is left to shell expansion.
function runAllArgs(command) {
  const ir = parse(typeof command === "string" ? command.trim() : "");
  if (ir.parseFailure) return null;
  let found = null;
  for (const seg of ir.segments) {
    const eff = resolveEffectiveSegment(seg);
    if (eff === null || !Array.isArray(eff.argv)) continue;
    const tokens = [eff.cmd0].concat(eff.argv);
    const raws = [eff.cmd0Raw].concat(eff.argvRaw || eff.argv);
    tokens.forEach((t, i) => {
      const norm = String(t).replace(/\\/g, "/");
      if (norm !== RUN_ALL_SUFFIX && !norm.endsWith(`/${RUN_ALL_SUFFIX}`)) return;
      found = found === null ? { args: tokens.slice(i + 1), raws: raws.slice(i + 1) } : false;
    });
  }
  if (!found) return null;
  return found.raws.some((r) => SHELL_EXPANSION_RE.test(String(r))) ? null : found.args;
}

// The option prefix of tests/run-all.sh, which owns it (its `case "$1"` loop; a drift test
// binds the two). Labels in the parser's order; a trailing `*` is a prefix. "skip" / "value"
// only set parallelism; "all" runs the full suite whatever follows; "end" is `--`; "unknown"
// cannot prove a full run (a deadline can cut it, a plan runs nothing, an unknown option exits 2).
const RUN_ALL_OPTIONS = Object.freeze({
  "--all": "all",
  "--print-plan": "unknown",
  "--lanes": "value",
  "--lanes=*": "skip",
  "--deadline": "unknown",
  "--deadline=*": "unknown",
  "--": "end",
  "-*": "unknown",
});

// The RUN_ALL_OPTIONS kind of one argument; null for a non-option (the parser stops there).
function optionKind(arg) {
  for (const [label, kind] of Object.entries(RUN_ALL_OPTIONS)) {
    if (label.endsWith("*") ? arg.startsWith(label.slice(0, -1)) : arg === label) return kind;
  }
  return null;
}

// The arguments after the option prefix, "full" when --all was given, or "unknown".
function afterOptions(args) {
  let all = false;
  let i = 0;
  while (i < args.length) {
    const kind = typeof args[i] === "string" ? optionKind(args[i]) : "unknown";
    if (kind === null) break;
    if (kind === "unknown") return "unknown";
    if (kind === "end") return all ? "full" : args.slice(i + 1);
    if (kind === "value" && i + 1 >= args.length) return "unknown";
    if (kind === "all") all = true;
    i += kind === "value" ? 2 : 1;
  }
  return all ? "full" : args.slice(i);
}

// "full" for no test path, the sorted test paths when every remaining argument is one, else
// "unknown". Options are read as run-all reads them (RUN_ALL_OPTIONS).
function selectionFromArgs(args, root) {
  if (!Array.isArray(args)) return "unknown";
  const rest = afterOptions(args);
  if (!Array.isArray(rest)) return rest;
  if (rest.length === 0) return "full";
  const out = [];
  for (const a of rest) {
    const rel = typeof a === "string" ? normalizeTestPath(a, root) : null;
    if (rel === null) return "unknown";
    if (!out.includes(rel)) out.push(rel);
  }
  return out.sort();
}

// The paths run-all printed a PASS/SKIP/FAIL/UNRUNNABLE line for.
function resultPaths(stdout, root) {
  const out = [];
  for (const line of String(stdout || "").replace(/\r\n/g, "\n").split("\n")) {
    for (const re of RESULT_LINE_RES) {
      const m = re.exec(line);
      const rel = m === null ? null : normalizeTestPath(m[1], root);
      if (rel !== null && !out.includes(rel)) out.push(rel);
    }
  }
  return out;
}

// The selection the run proves, given its trusted counts. results: null off the stdout route.
function proveSelection(selection, run, results) {
  if (selection === "unknown" || !run.trusted || !Array.isArray(run.failing)) return "unknown";
  if (selection === "full") return "full";
  const c = run.contract;
  if (c.executed + c.unrunnable !== selection.length) return "unknown";
  if (run.failing.some((p) => !selection.includes(p))) return "unknown";
  if (Array.isArray(results) && selection.some((p) => !results.includes(p))) return "unknown";
  return selection;
}

function previousParts(sessionId) {
  const state = readState(sessionId);
  const rt = state && state.steps ? state.steps.run_tests : null;
  return rt && Array.isArray(rt.run_parts) ? rt.run_parts.filter((e) => e && typeof e === "object") : [];
}

function inputVersionOf(cwd) {
  if (typeof cwd !== "string" || cwd === "") return null;
  return computeInputVersion(normalizeCwd(cwd) || cwd);
}

// The repo-relative form of a per-test list; null when an item is no test path or repeats, or when the
// list disagrees with the contract's count. A count of 0 needs no list.
function countedList(list, valid, count, root, toItem) {
  if (count === 0 && (list === undefined || list === null)) return [];
  if (!valid(list) || list.length !== count) return null;
  const out = list.map((v) => toItem(v, normalizeTestPath(typeof v === "string" ? v : v.path, root)));
  return out.includes(null) || new Set(out.map((v) => (typeof v === "string" ? v : v.path))).size !== count ? null : out;
}

// A SKIP: line that names no test is a child's own output, so it is no part of the count.
function skippedOf(part, run) {
  if (run.contract.skip === 0) return [];
  const list = part.skippedTests;
  const files = isSkippedList(list) ? list.filter((p) => normalizeTestPath(p, part.root) !== null) : list;
  return countedList(files, isSkippedList, run.contract.skip, part.root, (_, rel) => rel);
}

function unrunnableOf(part, run) {
  const toItem = (v, rel) => (rel === null ? null : { path: rel, missing: v.missing });
  return countedList(part.unrunnableTests, isUnrunnableList, run.contract.unrunnable, part.root, toItem);
}

// The selected tests proven to have passed: the selection minus the failing, skipped and UNRUNNABLE ones.
// null when any of the three lists is not whole.
function provePassed(selection, run, skipped, unrunnable) {
  if (!Array.isArray(selection) || skipped === null || unrunnable === null || run.failing.length !== run.contract.fail) return null;
  const other = run.failing.concat(skipped, unrunnable.map((u) => u.path));
  if (new Set(other).size !== other.length || other.some((p) => !selection.includes(p))) return null;
  return selection.filter((p) => !other.includes(p));
}

// The still-open and accepted tests whose file is gone from an existing root.
function absentPaths(prev, element, root, accepted) {
  if (element.late === true) return [];
  const m = openState(prev, []);
  const seen = element.failing.concat((element.unrunnable_tests || []).map((u) => u.path));
  const unlisted = m.blind.flatMap((b) => (Array.isArray(b.selection) ? b.selection : []));
  return [...new Set([...m.failing.keys(), ...m.unrunnable.keys(), ...m.unrun.keys(), ...unlisted, ...accepted])]
    .filter((p) => !seen.includes(p) && isTestFileGone(root, p));
}

// recordParts({ sessionId, part, run }) -> { runParts, element, before, after, merged, selection }: before and after
// are the open state around this run, merged its values; no accept is applied to any of them.
// part: { args, root, cwd, results, skippedTests, unrunnableTests, late }; run: { trusted, contract,
// failing, exits, hitCount, hitSummary, unrunnable, green } of this run alone. A late (add-only: late or
// pre-settlement, #3119) part never rebuilds run_parts.
// accepted: the paths of the accepts in the record.
function recordParts({ sessionId, part, run, accepted = [] }) {
  const prev = previousParts(sessionId);
  const selection = proveSelection(selectionFromArgs(part.args, part.root), run, part.results);
  const hitSummary = Array.isArray(run.hitSummary) ? run.hitSummary : [];
  const skipped = run.trusted ? skippedOf(part, run) : null;
  const unrunnable = run.trusted ? unrunnableOf(part, run) : null;
  const element = {
    seq: nextSeq(prev),
    selection,
    failing: Array.isArray(run.failing) ? run.failing : [],
    exits: run.exits && typeof run.exits === "object" ? run.exits : {},
    hits: Number.isInteger(run.hitCount) ? run.hitCount : 0,
    hit_ids: hitSummary.map(hitTestId).filter((id) => id !== null),
    hit_summary: hitSummary,
    unrunnable: Number.isInteger(run.unrunnable) ? run.unrunnable : 0,
    input_version: inputVersionOf(part.cwd),
    passed: provePassed(selection, run, skipped, unrunnable),
    unrunnable_tests: unrunnable,
    enumerated: run.trusted === true && Array.isArray(run.failing) && run.failing.length === run.contract.fail,
    green: run.green === true,
    absent: [],
    root: typeof part.root === "string" ? part.root : null,
    ...(part.late === true ? { late: true } : {}),
  };
  const before = openState(prev, []);
  element.absent = absentPaths(prev, element, element.root, accepted);
  const runParts = isRebuild(element) ? [element] : foldParts(closeUnrun(prev, element).concat([element]));
  return { runParts, element, before, after: openState(runParts, []), merged: mergeParts(runParts, []), selection };
}

module.exports = {
  RUN_ALL_OPTIONS, runAllArgs, selectionFromArgs, resultPaths, proveSelection, mergeParts, recordParts,
};

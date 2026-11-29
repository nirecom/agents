"use strict";
// Live batch of bin/run-tests-baseline (#3071): one node per stage reads the capture the shell wrote, runs the
// comparison side result parser over it, and evaluates decide. Writes exactly one output line per input row.
//   branch: in `rel  recordedExit` -> out `rowId  word` (word = cache vocabulary, '-' when none).
//   base:   in `rel  runRel  branchWord  branchResDir  tfc  oldClass  oldDetail` (paths escaped as in the shadow)
//           -> out `observation  rowId  class  detail  newCount  newHead  apply`.
// The shell owns every write (cache, ledger, CLS / DET); this file only reads.
const fs = require("node:fs");
const { decide, explainDecision, evaluateGroups, DETAILS_DECIDED_OUTSIDE_DECIDE, DETAILS_FROM_REUSE_PATH } = require("../run-tests-baseline-decide");
const { readRenameMap } = require("../run-tests-baseline-compare/records");
const { makeNormalizer } = require("../run-tests-baseline-compare/normalize");
const { inOutside } = require("../run-tests-baseline-decide-shadow/compare-one");
const { decodePath } = require("../run-tests-baseline-decide-shadow/escape");
const { caseComparison } = require("./table1");
const { branchCacheResult, wordOfGroupI } = require("./vocabulary");
const { toNative, rows, lastCapture, captureResult } = require("./capture");

const OUTSIDE = [...DETAILS_DECIDED_OUTSIDE_DECIDE, ...DETAILS_FROM_REUSE_PATH];
const TFC = { 0: "changed", 1: "unchanged", 2: "unknown" };
// Rows the shell settles itself before decide (a recordable or budget-cut base timeout: rtb_cls_base_timeout).
const SHELL_ROWS = ["ii-base-timeout"];
const R = (verdict, termination, exitCode, hitKind = "none") => ({ verdict, termination, exitCode, hitKind });
// A representative branch side result per cache word: the base stage reads the word, not the run (cache hits have no run).
const BRANCH_OF_WORD = {
  "fails-alone": R("FAIL", "completed", 1), "inconclusive:rc-124": R("FAIL", "completed", 124),
  "inconclusive:rc-142": R("FAIL", "completed", 142), "inconclusive:skip": R("SKIP", "completed", 77),
  "inconclusive:unsupported": R("-", "unsupported", null), "inconclusive:unrunnable": R("-", "unrunnable", null),
  "inconclusive:decoy": R("FAIL", "completed", 1, "root-decoy-or-worktree-change"),
};
const branchOfWord = (w) => (/^timeout-after-/.test(w) ? R("-", "timeout", 124) : BRANCH_OF_WORD[w] || null);
const dash = (v) => (v === null || v === undefined || v === "" ? "-" : String(v));

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) o[String(argv[i]).replace(/^--/, "")] = argv[i + 1] === undefined ? "" : argv[i + 1];
  if (!["branch", "base"].includes(o.stage)) throw new Error("--stage must be branch|base");
  for (const f of ["input", "capture"]) if (!o[f]) throw new Error(`missing: --${f}`);
  return o;
}

function branchLine(cols, captures) {
  const [rel, recordedExit] = cols;
  const row = lastCapture(captures, "branch", rel);
  if (!row) return "-\t-";
  const side = captureResult(row).res;
  const out = evaluateGroups({ branchResult: side, baseResult: null }, ["i"]);
  if (!out) throw new Error(`no group i row for ${rel}`);
  const word = out.output.needsBaseResult ? branchCacheResult(side, recordedExit) : wordOfGroupI(out.output, recordedExit, side);
  return `${out.rowId}\t${dash(word)}`;
}

function baseLine(cols, captures, opts) {
  const [, runRel, word, brRes, tfc, oldCls, oldDet] = cols;
  const row = runRel ? lastCapture(captures, "merge-base", runRel) : null;
  if (!row) return "not-run\t-\t-\t-\t0\t[]\t0";
  const base = captureResult(row);
  const obs = base.res.termination === "completed" ? "observed" : "not-observed";
  const branchResult = branchOfWord(word);
  if (!branchResult) return `${obs}\t-\t-\t-\t0\t[]\t0`;
  const { fields, full } = caseComparison({ resDir: toNative(decodePath(brRes)) }, base, opts);
  const input = { branchResult, baseResult: base.res, testFileChange: TFC[tfc] || "unknown", caseComparison: fields };
  const why = explainDecision(input);
  const out = decide(input);
  if (out.class === undefined) return `${obs}\t${why.rowId}\t-\t-\t0\t[]\t0`;
  const c = why.fieldRead ? full[why.fieldRead] : null;
  const oldBare = String(oldDet).replace(/-via-rename:.*$/, "");
  const apply = !SHELL_ROWS.includes(why.rowId) && !inOutside(OUTSIDE, oldCls, oldBare) ? 1 : 0;
  return [obs, why.rowId, out.class, out.detail, c ? c.count : 0, c ? JSON.stringify(c.head) : "[]", apply].join("\t");
}

function main(argv) {
  const o = parseArgs(argv);
  const captures = rows(o.capture);
  const opts = { normalize: makeNormalizer({ root: o.root || "", baseWt: o["base-wt"] || "" }),
    renames: o.map ? readRenameMap(toNative(o.map)) : new Map() };
  // rel and runRel stay escaped: the capture's rel column is escaped the same way.
  const lines = rows(o.input).map((r) => (o.stage === "branch" ? branchLine(r.cols, captures) : baseLine(r.cols, captures, opts)));
  fs.writeSync(1, lines.length ? `${lines.join("\n")}\n` : "");
  return 0;
}

module.exports = { main, branchOfWord };

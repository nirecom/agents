"use strict";
// Case comparison of a branch side and a merge base side under the three readings decide's table 1 takes,
// with the comparer bin/lib/run-tests-baseline-compare.js uses (one source for the live batch and the shadow).
const { readSide } = require("../run-tests-baseline-compare/records");
const { compareSides } = require("../run-tests-baseline-compare/diff");

const VERDICTS = ["same", "new", "no-records", "branch-missing", "base-missing"];
const FAILED = Object.freeze({ verdict: "compare-failed", count: 0, head: [], all: [], fpBase: "", fpBranch: "" });

// caseComparison({ resDir }, { resDir }, { normalize, renames }) -> { fields, full }; full[field] carries
// verdict, count, head, all, fpBase and fpBranch as the comparer's RESULT line does.
function caseComparison(branch, base, opts) {
  const one = (branchRes, end) => {
    try {
      const r = compareSides(readSide(base.resDir), readSide(branchRes), Object.assign({}, opts, { end }));
      return VERDICTS.includes(r.verdict) ? r : Object.assign({}, FAILED);
    } catch { return Object.assign({}, FAILED); }
  };
  const full = {
    branchRecordsAsNormal: one(branch.resDir, "normal"),
    branchRecordsAsInterrupted: one(branch.resDir, "interrupted"),
    // Read as no records: a nonexistent dir yields an empty comparison side.
    branchRecordsIgnored: one(`${branch.resDir}.decide-shadow-none-${process.pid}`, "normal"),
  };
  const fields = {};
  for (const k of Object.keys(full)) fields[k] = full[k].verdict;
  return { fields, full };
}

module.exports = { caseComparison };

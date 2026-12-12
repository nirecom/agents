"use strict";
// Node part of shadow step (b): reads the input, capture, rename map, and test file change status written by the
// parent shell, calls decide per test, checks it against live, and writes the divergence log in one go. Never touches live values.
const fs = require("node:fs");
const { decide, explainDecision, DETAILS_DECIDED_OUTSIDE_DECIDE, DETAILS_FROM_REUSE_PATH } = require("../run-tests-baseline-decide");
const { readRenameMap } = require("../run-tests-baseline-compare/records");
const { makeNormalizer } = require("../run-tests-baseline-compare/normalize");
const { caseComparison } = require("../run-tests-baseline-live/table1");
const { compareOne, inOutside } = require("./compare-one");
const { decodePath } = require("./escape");
const { toNative, rows, lastCapture, captureResult } = require("../run-tests-baseline-live/capture");

// The header stays v1 so v1 readers keep working; v2 shows only as trailing RUN / COMPARED columns.
const HEADER = "# run-tests-baseline decide shadow v1";
const FLAGS = ["input", "capture", "map", "tfc", "root", "base-wt", "b2", "head", "log", "started-ms"];
const DIRECTIONS = ["decide-vs-old", "old-vs-decide"];
const OUTSIDE = [...DETAILS_DECIDED_OUTSIDE_DECIDE, ...DETAILS_FROM_REUSE_PATH];
const TFC = { 0: "changed", 1: "unchanged", 2: "unknown" };
const INPUT_COLS = 11;
// Column 1 of a carried row (`carried:<i>`, two columns only; _rtb_decide_shadow_prepare writes it).
const CARRIED_PREFIX = "carried:";

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) o[String(argv[i]).replace(/^--/, "")] = argv[i + 1] === undefined ? "" : argv[i + 1];
  const absent = FLAGS.filter((f) => o[f] === undefined);
  if (absent.length) throw new Error(`missing: --${absent.join(" --")}`);
  if (o.direction === undefined || o.direction === "") o.direction = DIRECTIONS[0];
  if (!DIRECTIONS.includes(o.direction)) throw new Error(`--direction must be ${DIRECTIONS.join("|")}`);
  return o;
}

const SAME = { branchRecordsAsNormal: "same", branchRecordsAsInterrupted: "same", branchRecordsIgnored: "same" };
const isTimeout = (r) => r.termination === "timeout" || r.termination === "interrupted-by-outer-watchdog";
const newSuffix = (count, head) => (Number(count) > 0 ? ` new=${count} head=${head}` : "");

// Adds to the decide detail the same marks live adds (rename and new lines).
function decidedDetail(out, input, full, fieldRead, old) {
  let det = out.detail;
  if (old && input.baseResult && !(isTimeout(input.branchResult) && det === "timeout-at-base")) det += `-via-rename:${old}`;
  const c = fieldRead && full ? full[fieldRead] : null;
  return det + (c ? newSuffix(c.count, JSON.stringify(c.head)) : "");
}

// A live branch word that replaced the old one (input columns 9-11, #3071) leaves no old reading to compare
// against, so it is always an unrecorded COMPARED row, even where the test would have been NO_COMPARISON.
// Only an 11-column row carries them; an 8-column row (or one a raw TAB shifted) has none.
function oneTest(t, ctx) {
  const r = compareTest(t, ctx);
  const [, rel, , , liveClass, liveDet, , , oldWord, oldCls, oldDet] = t.cols;
  if (t.cols.length !== INPUT_COLS || !oldWord) return r;
  const c = r.kind === "COMPARED" ? r.line.split("\t")
    : ["COMPARED", rel, "", "", liveClass || "-", liveDet || "-", "", "null", "null", "-"];
  c[2] = oldCls || "-";
  c[3] = `${oldDet || "-"} branch-word=${oldWord}`;
  c[6] = "unrecorded";
  return { kind: "COMPARED", result: "unrecorded", line: c.join("\t") };
}

function compareTest(t, ctx) {
  const [, rel, runRel, old, liveClass, liveDet, newc, newh] = t.cols;
  const liveDetail = `${liveDet}${newSuffix(newc, newh)}`;
  const noLine = (reason) => ({ line: `NO_COMPARISON\t${rel}\t${reason}`, kind: "NO_COMPARISON" });
  // A row the previous run of the interval classified (#3088): this run never launched it, so nothing to compare.
  if (String(t.cols[0]).startsWith(CARRIED_PREFIX)) return noLine("carried-from-previous-run");
  if (inOutside(OUTSIDE, liveClass, String(liveDet).replace(/-via-rename:.*$/, ""))) return noLine("outside-decide");
  const brRow = lastCapture(ctx.captures, "branch", rel);
  if (!brRow) return noLine("branch-result-reused-from-cache");
  const baseRow = runRel ? lastCapture(ctx.captures, "merge-base", runRel) : null;
  let input; let decision; let full = null; let rowId;
  try {
    const branch = captureResult(brRow);
    const base = baseRow ? captureResult(baseRow) : null;
    let fields = Object.assign({}, SAME);
    if (base) ({ fields, full } = caseComparison(branch, base, ctx.cmpOpts));
    input = { branchResult: branch.res, baseResult: base ? base.res : null,
      testFileChange: ctx.b2 ? (ctx.tfc.get(t.cols[0]) || "unknown") : "unknown", caseComparison: fields };
    const out = decide(input);
    const why = explainDecision(input);
    rowId = why.rowId;
    decision = out.class !== undefined
      ? { class: out.class, detail: decidedDetail(out, input, full, why.fieldRead, decodePath(old)) } : out;
  } catch { return noLine("capture-unreadable"); }
  const r = compareOne({ rel, captureRow: brRow.raw, decision, liveClass, liveDetail,
    outsideDetails: OUTSIDE, decideInput: input });
  if (r.kind === "NO_COMPARISON") return noLine(r.reason);
  const result = r.result === "recorded" ? `recorded:${r.recordId}` : r.result;
  const decCls = decision.class !== undefined ? decision.class : "-";
  const decDet = decision.class !== undefined ? decision.detail : `outside:${decision.decidedOutsideDecide}`;
  const baseJson = input.baseResult ? JSON.stringify(input.baseResult) : "null";
  return { kind: "COMPARED", result: r.result,
    line: ["COMPARED", rel, liveClass, liveDetail, decCls, decDet, result, JSON.stringify(input.branchResult), baseJson, rowId].join("\t") };
}

function main(argv) {
  const o = parseArgs(argv);
  const tfc = new Map(rows(o.tfc).map((r) => [r.cols[0], TFC[r.cols[1]] || "unknown"]));
  const ctx = { captures: rows(o.capture), tfc, b2: o.b2,
    cmpOpts: { normalize: makeNormalizer({ root: o.root, baseWt: o["base-wt"] }), renames: readRenameMap(toNative(o.map)) } };
  const n = { compared: 0, matched: 0, recorded: 0, unrecorded: 0, no_comparison: 0 };
  const body = [];
  for (const t of rows(o.input)) {
    const r = oneTest(t, ctx);
    body.push(r.line);
    if (r.kind === "NO_COMPARISON") { n.no_comparison += 1; continue; }
    n.compared += 1;
    n[r.result === "match" ? "matched" : r.result] += 1;
  }
  const started = Number(o["started-ms"]);
  const elapsed = Number.isFinite(started) && started > 0 ? Math.max(0, Date.now() - started) : 0;
  const summary = ["SUMMARY", ...Object.keys(n).map((k) => `${k}=${n[k]}`), "skipped=-", `elapsed_ms=${elapsed}`].join("\t");
  const run = ["RUN", Math.floor(Date.now() / 1000), o.head, o.b2 || "-", "format=v2", `direction=${o.direction}`].join("\t");
  fs.writeFileSync(toNative(o.log), `${[HEADER, run, ...body, summary].join("\n")}\n`);
  process.stdout.write(`compared=${n.compared} unrecorded=${n.unrecorded} no_comparison=${n.no_comparison}\n`);
  return 0;
}

module.exports = { main, oneTest };

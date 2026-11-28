"use strict";
// Reads the 11-column capture TSV the shell writes per rtb_exec_one call (side rel logdir seq returnCode rc
// timedout unsupported decoy state unrunnable) into comparison side results. Shared by the live batch and the shadow.
const fs = require("node:fs");
const path = require("node:path");
const { parseComparisonSideResult } = require("../run-tests-baseline-comparison-side-result");

const CAPTURE_COLS = 11;

// Node fs cannot read the Git Bash drive-letter form, so convert it to the Windows drive form.
const toNative = (p) => (process.platform === "win32" ? String(p).replace(/^\/([a-zA-Z])\//, "$1:/") : String(p));

const readLines = (file) => {
  try { return fs.readFileSync(toNative(file), "utf8").split(/\r?\n/).filter((l) => l !== ""); } catch { return []; }
};

const rows = (file) => readLines(file).map((l) => ({ raw: l, cols: l.split("\t") }));

// The last capture row whose comparison side and rel both match.
function lastCapture(captures, side, rel) {
  let hit = null;
  for (const r of captures) if (r.cols[0] === side && r.cols[1] === rel) hit = r;
  return hit;
}

// captureResult(row) -> { res, resDir }; throws on a row of the wrong shape.
function captureResult(row) {
  if (row.cols.length !== CAPTURE_COLS) throw new Error("capture row has a wrong column count");
  const [, , logdir, seq, returnCode, rc, timedout, unsupported, decoy, state, unrunnable] = row.cols;
  const res = parseComparisonSideResult({ RTB_EXEC_STATE: state, RTB_EXEC_DECOY: decoy, returnCode, RTB_EXEC_RC: rc,
    RTB_EXEC_TIMEDOUT: timedout, RTB_EXEC_UNSUPPORTED: unsupported, RTB_EXEC_UNRUNNABLE: unrunnable },
  readLines(path.join(toNative(logdir), `${seq}.err`)));
  return { res, resDir: path.join(toNative(logdir), `${seq}.res`) };
}

module.exports = { CAPTURE_COLS, toNative, readLines, rows, lastCapture, captureResult };

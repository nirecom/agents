"use strict";
// hooks/lib/test-result-lists.js — which tests a run skipped or could not run, read from run-all's column-0
// `SKIP: <path>` and `UNRUNNABLE: <path> (missing: <label>)` lines (#3115). The worker route carries the same
// two lists as result fields. A child's UNRUNNABLE: line arrives neutralized, its `SKIP: <reason>` line does
// not: run-all's own is the one followed by a case line of the same file, which a child cannot print.

const SKIP_RE = /^SKIP: (\S.*)$/;
const CASE_LINE_RE = /^(?:PASS|FAIL|SKIP|XFAIL|XPASS) /;
const TEST_PATH_RE = /(?:^|[\\/])tests[\\/]/;
const UNRUNNABLE_RE = /^UNRUNNABLE: (\S.*?) \(missing: ([^)\s][^)]*)\)[ \t]*$/;
const MISSING_TEST_FILE = "test file";

const isText = (v) => typeof v === "string" && v.trim() !== "";
const isUnrunnableItem = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && isText(v.path) && isText(v.missing);

function isCaseLineOf(line, file) {
  return CASE_LINE_RE.test(line) && line.replace(CASE_LINE_RE, "").startsWith(`${file}::`);
}

// Paths are as printed; the recorder makes them repo-relative. Output without case lines falls back to the
// SKIP: lines that name a path under tests/.
function parseResultLists(stdout) {
  const confirmed = [];
  const pathLike = [];
  const unrunnable = [];
  const lines = String(stdout || "").replace(/\r\n/g, "\n").split("\n");
  lines.forEach((line, i) => {
    const s = SKIP_RE.exec(line);
    if (s !== null) {
      const file = s[1].trimEnd();
      if (isCaseLineOf(lines[i + 1] || "", file)) confirmed.push(file);
      else if (TEST_PATH_RE.test(file)) pathLike.push(file);
    }
    const u = UNRUNNABLE_RE.exec(line);
    if (u !== null) unrunnable.push({ path: u[1], missing: u[2].trimEnd() });
  });
  return { skipped: confirmed.length > 0 ? confirmed : pathLike, unrunnable };
}

const isSkippedList = (v) => Array.isArray(v) && v.every(isText);
const isUnrunnableList = (v) => Array.isArray(v) && v.every(isUnrunnableItem);
const copyUnrunnable = (list) => list.map(({ path, missing }) => ({ path, missing }));
const lacksTestFile = (missing) => String(missing).split(", ").includes(MISSING_TEST_FILE);

module.exports = { parseResultLists, isSkippedList, isUnrunnableList, copyUnrunnable, lacksTestFile };

"use strict";
// bin/workflow/lib/run-tests-baseline-evidence/rerun-list.js — the paths a partial rerun must cover (#2803):
// the failing, UNRUNNABLE, worktree-change HIT and not yet run (#3331) tests run_parts leaves open and whose file exists. A factor
// no partial run can close needs a full rerun (exit 9); with no such path left, any existing test does
// (exit 11, #3115): an empty list with exit 0 would run the whole suite. Read-only.

const path = require("path");

const HOOKS = path.join(__dirname, "..", "..", "..", "..", "hooks");
const { isTestFileGone } = require(path.join(HOOKS, "lib", "test-file-gone"));
const { currentAccepts } = require(path.join(HOOKS, "workflow-run-tests", "accept-record"));
const { residualOf, partsOf } = require(path.join(HOOKS, "workflow-run-tests", "apply-parts"));
const { RESET_EXIT, ANY_TEST_EXIT, needsFullRun, factorText } = require(path.join(HOOKS, "workflow-run-tests", "open-factors"));
const EXIT = { OK: 0, STATE: 3, FULL: 9, ANY_TEST: 11 };

function stateIo() {
  return require(path.join(HOOKS, "workflow-state", "state-io"));
}

const result = (code, stdout, stderr) => ({ code, stdout, stderr });

function pathsOf(factor) {
  if (typeof factor.path === "string") return [factor.path];
  return Array.isArray(factor.selection) ? factor.selection : [];
}

// -> { code, stdout, stderr }.
function rerunList(sessionId) {
  let entry;
  try {
    const state = stateIo().readState(sessionId);
    entry = state && state.steps ? state.steps.run_tests || null : null;
  } catch (e) {
    return result(EXIT.STATE, null, `state read failed: ${e.message}`);
  }
  if (!entry) return result(EXIT.STATE, null, "run_tests has no state entry");
  const { factors } = residualOf(entry, currentAccepts(entry).list);
  if (factors.length === 0) return result(EXIT.OK, "", null);
  const full = factors.filter(needsFullRun);
  if (full.length > 0) return result(EXIT.FULL, null, factorText(full));
  const { root } = partsOf(entry).at(-1);
  const gone = factors.filter((f) => f.kind === "hit" && isTestFileGone(root, f.path)).map((f) => f.path);
  if (gone.length > 0) return result(EXIT.FULL, null, `the test file of a HIT is gone (${gone.join(", ")}): ${RESET_EXIT}`);
  const paths = [...new Set(factors.flatMap(pathsOf))].filter((p) => !isTestFileGone(root, p));
  if (paths.length > 0) return result(EXIT.OK, paths.map((p) => `${p}\n`).join(""), null);
  return result(EXIT.ANY_TEST, null, `no open test is left to rerun; ${ANY_TEST_EXIT}; a green run settles the step`);
}

module.exports = { EXIT, rerunList };

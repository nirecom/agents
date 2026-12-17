"use strict";
// bin/lib/audit-test-debt/targets.js — the paths one test debt audit run runs (#3291): within the plan, the union of
// (i) the paths not observed in the generation, (ii) the tests bin/select-tests.sh relates to the change since the last
// published Audit-Head, (iii) this node's xfail rows and (iv) the last published run's not-run paths.
const path = require("node:path");
const { relTo } = require("./lines");

const SELECT_TIMEOUT_MS = 30 * 60 * 1000;
const SELECT_SCRIPT = path.join(__dirname, "..", "..", "select-tests.sh").replace(/\\/g, "/");

// selectTargets({planPaths, observed, genStartEpoch, changed, ledger, node, notRun}) -> [path] in plan order.
function selectTargets({ planPaths, observed, genStartEpoch, changed, ledger, node, notRun }) {
  const unobserved = (p) => !observed.has(p) || observed.get(p).epoch < genStartEpoch;
  const xfail = ledger.filter((e) => e.kind === "xfail" && e.node === node).map((e) => e.path);
  const want = new Set(changed.concat(xfail, notRun));
  return planPaths.filter((p) => unobserved(p) || want.has(p));
}

// changedTests({checkoutDir, sha, launch, timeoutMs}) -> [checkout-relative path]: select-tests.sh <sha> run in the
// checkout. Any non-zero exit, spawn error, timeout or signal throws: an empty answer must mean "no related test".
function changedTests({ checkoutDir, sha, launch, timeoutMs = SELECT_TIMEOUT_MS }) {
  const r = launch({ script: SELECT_SCRIPT, args: [sha], cwd: checkoutDir, timeoutMs });
  if (!r || r.error || r.signal || r.status !== 0) {
    const why = !r ? "no result" : r.error ? r.error.code || r.error.message : r.signal ? `signal ${r.signal}` : `exit ${r.status}`;
    throw new Error(`the test selection (bin/select-tests.sh) failed: ${why}; nothing is published — fix it or run with --full`);
  }
  const rel = relTo(checkoutDir);
  // Git Bash may answer through a mount (%TEMP% as /tmp), which shares only the checkout's last segments with it.
  const tail = `/${path.basename(path.dirname(checkoutDir))}/${path.basename(checkoutDir)}/`;
  const inCheckout = (line) => {
    const p = rel(line);
    if (!/^(\/|[A-Za-z]:)/.test(p)) return p;
    const at = p.indexOf(tail);
    if (at < 0) throw new Error("bin/select-tests.sh answered a path outside the checkout; nothing is published — fix it or run with --full");
    return p.slice(at + tail.length);
  };
  return [...new Set(String(r.stdout || "").split(/\r?\n/).filter((l) => l.trim() !== "").map((l) => inCheckout(l.trim())))];
}

module.exports = { selectTargets, changedTests, SELECT_TIMEOUT_MS };

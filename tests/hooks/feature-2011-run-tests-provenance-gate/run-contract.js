"use strict";
// Tests: hooks/workflow-run-tests.js
// Tags: TL2, workflow, run-tests, run-outcome, run-contract, unrunnable, legacy-shape, exit-77, escape-hatch, tombstone, hook, scope:issue-specific
// The hook against the RUN_CONTRACT line (#2501): groups k, l, m of feature-1665-run-outcome.sh.
// The case markers sit in the dispatcher (feature-2011-run-tests-provenance-gate.js), which calls
// F.setup() before requiring this file.

const { test } = require("node:test");
const { noNewFailures } = require("../../lib/case-verdict");
const F = require("../../lib/run-tests-outcome-fixture");

const RUNALL = `bash ${F.ROOT_FWD}/tests/run-all.sh`;
const DISPATCH = `node ${F.ROOT_FWD}/bin/worker-dispatch.js test-runner ${F.ROOT_FWD} ${F.fwd(F.tmp())}/s.control/worker-test-runner.json`;
const ABSENT = "(absent)";
const NO_MESSAGE = "(none)";

const fails = () => F.totals.failed;
// cases(name, fn) — kept under the group its name starts with; register(group) hands that group to node:test.
const groups = { k: [], l: [], m: [] };
const cases = (name, fn) => groups[name[0]].push([name, fn]);
const register = (group) => {
  for (const [name, fn] of groups[group]) test(name, () => noNewFailures(fails, fn));
};

const mark = (sid, step, value, extra) => F.mod("hooks/workflow-state").markStep(sid, step, value, extra || {});
// A null annotation disappears from the projection: "(absent)" is what a cleared field looks like.
const field = (sid, key) => {
  const v = F.runTests(sid)[key];
  return v === undefined || v === null ? ABSENT : String(v);
};
const is = (name, sid, key, want) => F.check(name, () => F.eq(field(sid, key), want, key));
const has = (name, msg, needle) => F.check(name, () => (msg.includes(needle) ? null : `missing=${needle} in=${F.show(msg)}`));

// message(out) — systemMessage plus additionalContext: a demotion shows only its head in the first,
// the guidance (count, install, rebase) is in the second.
function message(out) {
  let o;
  try {
    o = JSON.parse(out);
  } catch {
    return NO_MESSAGE;
  }
  if (!o || typeof o.systemMessage !== "string") return NO_MESSAGE;
  const ctx = o.hookSpecificOutput && o.hookSpecificOutput.additionalContext;
  return typeof ctx === "string" && ctx ? `${o.systemMessage}\n${ctx}` : o.systemMessage;
}

// Every session starts with write_tests complete; runall and worker return the hook's message.
const fresh = (sid) => {
  mark(sid, "write_tests", "complete");
  return sid;
};
const runall = (sid, exit, stdout) => message(F.hook(sid, RUNALL, exit, stdout));
const worker = (sid, stdout) => message(F.hook(sid, DISPATCH, 0, stdout));

// payload(contract, status, exit, summary) — the shape bin/worker-dispatch/emit.js renders. The log
// tail carries no RUN_CONTRACT line: a second one would make the payload unattributable by design.
const payload = (contract, status, exit, summary) => [
  contract, `status: ${status}`, `exit_code: ${exit}`, "duration_seconds: 4", `summary: '${summary || "worker run"}'`,
  "failing_tests: []", "log_tail: |", "  PASS: alpha", "  PASS: beta",
].join("\n");

const contract4 = (p, f, s) => `RUN_CONTRACT: PASS=${p} FAIL=${f} SKIP=${s} EXECUTED=${p + f + s}`;
const contract6 = (p, f, s, u) => `${contract4(p, f, s)} UNRUNNABLE=${u} TIMEOUT=0`;
const results4 = (p, f, s) => `Results: PASS=${p}  FAIL=${f}  SKIP=${s}`;
const results6 = (p, f, s, u) => `${results4(p, f, s)}  UNRUNNABLE=${u}  TIMEOUT=0`;
const stdout4 = (body, p, f, s) => [...body, "", results4(p, f, s), contract4(p, f, s)].join("\n");
const stdout6 = (body, p, f, s, u) => [...body, "", results6(p, f, s, u), contract6(p, f, s, u)].join("\n");

const ALPHA = ["Running tests/alpha.sh", "PASS: alpha"];
const BROKEN = ["Running tests/broken.sh", "FAIL: tests/broken.sh (exit 1)"];
const P_LINE = "UNRUNNABLE: tests/p.Tests.ps1 (missing: Pester>=5.0)";
const Q_LINE = "UNRUNNABLE: tests/q.Tests.ps1 (missing: Pester>=5.0)";
const TWO_MISSING = [P_LINE, Q_LINE, "Missing runtimes: Pester>=5.0 (2 files)"];

const GREEN6 = stdout6(ALPHA, 5, 0, 0, 0);
const GREEN4 = stdout4(ALPHA, 5, 0, 0);
const UNRUN = stdout6([...ALPHA, ...TWO_MISSING], 3, 0, 0, 2);
const UNRUN_TWO_LABELS = stdout6([
  ...ALPHA, P_LINE, Q_LINE, "UNRUNNABLE: tests/r_test.py (missing: uv)", "Missing runtimes: Pester>=5.0 (2 files), uv (1 file)",
], 3, 0, 0, 3);
const FAIL_UNRUN = stdout6([...BROKEN, ...TWO_MISSING], 2, 1, 0, 2);
const FAIL_UNRUN_ONE = stdout6([...BROKEN, P_LINE, "Missing runtimes: Pester>=5.0 (1 files)"], 2, 1, 0, 1);
const ALL_UNRUN = stdout6(TWO_MISSING, 0, 0, 0, 2);
const FAIL6 = stdout6(BROKEN, 2, 1, 0, 0);
const FAIL4 = stdout4(BROKEN, 2, 1, 0);
const ALL_SKIP = stdout6(["Running tests/alpha.sh", "SKIP: alpha"], 0, 0, 2, 0);

// --- K: the 6-field contract. A parser that stops at EXECUTED=N reads every green run as
// stdout-unattributed; a FAIL=0 run with UNRUNNABLE>0 pends with one message on both routes.

cases("k: a green contract completes with 6 fields and pends with 4", () => {
  const k1 = fresh("f1665-k1");
  const m1 = runall(k1, 0, GREEN6);
  is("K1/6-field-green-status-complete", k1, "status", "complete");
  is("K1/6-field-green-outcome-pass", k1, "run_outcome", "pass");
  F.check("K1/6-field-green-no-demotion-message", () => F.eq(m1, NO_MESSAGE, "message"));

  const k2 = fresh("f1665-k2");
  const m2 = runall(k2, 0, GREEN4);
  is("K2/4-field-green-status-pending", k2, "status", "pending");
  has("K2/4-field-green-reason-contract-legacy-shape", m2, "(contract-legacy-shape)");
  is("K2/4-field-green-outcome-withheld", k2, "run_outcome", ABSENT);
});

const namesCount = (name, msg, n) => F.check(name, () =>
  (new RegExp(`UNRUNNABLE[^0-9]*${n}(?![0-9])`).test(msg) && /Missing runtimes/.test(msg) ? null : `message=${F.show(msg)}`));

cases("k: a run short of a runtime pends with one message on both routes", () => {
  const k3 = fresh("f1665-k3");
  const direct = runall(k3, 0, UNRUN);
  is("K3/runall-unrunnable-status-pending", k3, "status", "pending");
  has("K3/runall-reason-contract-unrunnable", direct, "(contract-unrunnable)");
  is("K3/runall-outcome-unrunnable", k3, "run_outcome", "unrunnable");

  // The pass-only allowlist vetoes `unrunnable`; the reported reason is still contract-unrunnable.
  const k4 = fresh("f1665-k4");
  const viaWorker = worker(k4, payload(contract6(3, 0, 0, 2), "unrunnable", 0));
  is("K4/worker-unrunnable-status-pending", k4, "status", "pending");
  has("K4/worker-reason-contract-unrunnable", viaWorker, "(contract-unrunnable)");
  is("K4/worker-outcome-unrunnable", k4, "run_outcome", "unrunnable");

  F.check("K5/same-message-on-both-routes", () => {
    if (direct === NO_MESSAGE || viaWorker === NO_MESSAGE) return `a route produced no systemMessage: runall=${direct} worker=${viaWorker}`;
    return F.eq(viaWorker, direct, "worker message");
  });
  namesCount("K6/runall-message-names-count-and-missing-runtimes", direct, 2);
  namesCount("K6/worker-message-names-count-and-missing-runtimes", viaWorker, 2);
});

const notUnrunnable = (name, msg) => F.check(name, () => {
  if (msg === NO_MESSAGE) return "no systemMessage";
  return msg.includes("contract-unrunnable") ? msg : null;
});

cases("k: a real failure outranks the missing runtime", () => {
  const direct = runall(fresh("f1665-k7a"), 0, FAIL_UNRUN);
  has("K7a/runall-fail-and-unrunnable-reason-contract-invalid", direct, "(contract-invalid)");
  notUnrunnable("K7a/runall-fail-and-unrunnable-not-contract-unrunnable", direct);

  const k7b = fresh("f1665-k7b");
  const viaWorker = worker(k7b, payload(contract6(2, 1, 0, 2), "fail", 1));
  has("K7b/worker-fail-and-unrunnable-reason-worker-status-veto", viaWorker, "(worker-status-veto)");
  notUnrunnable("K7b/worker-fail-and-unrunnable-not-contract-unrunnable", viaWorker);
  is("K7b/worker-fail-and-unrunnable-outcome-fail", k7b, "run_outcome", "fail");
});

cases("k: every selected test UNRUNNABLE gives the same outcome on both routes", () => {
  const k8a = fresh("f1665-k8a");
  const direct = runall(k8a, 0, ALL_UNRUN);
  is("K8a/runall-all-unrunnable-status-pending", k8a, "status", "pending");
  has("K8a/runall-all-unrunnable-reason-contract-unrunnable", direct, "(contract-unrunnable)");
  namesCount("K8a/runall-all-unrunnable-message-names-count", direct, 2);
  is("K8a/runall-all-unrunnable-outcome-unrunnable", k8a, "run_outcome", "unrunnable");

  const k8b = fresh("f1665-k8b");
  const viaWorker = worker(k8b, payload(contract6(0, 0, 0, 2), "unrunnable", 0));
  is("K8b/worker-all-unrunnable-status-pending", k8b, "status", "pending");
  has("K8b/worker-all-unrunnable-reason-contract-unrunnable", viaWorker, "(contract-unrunnable)");
  is("K8b/worker-all-unrunnable-outcome-unrunnable", k8b, "run_outcome", "unrunnable");
});

// K9: anything but whitespace after the contract's fields is no contract. A cut-off
// `UNRUNNABLE=1 TIMEOUT=` used to parse as its 4-field prefix and complete a run whose files never
// launched; self-inconsistent counts are no contract either. [name, reject | accept | legacy, line]
const BASE = "RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1";
const LINE_ROWS = [
  ["cutoff-timeout-value", "reject", `${BASE} UNRUNNABLE=1 TIMEOUT=`],
  ["cutoff-pair-half", "reject", `${BASE} UNRUNNABLE=1`],
  ["junk-after-fields", "reject", `${BASE} junk`],
  ["count-past-exact-integers", "reject", "RUN_CONTRACT: PASS=99999999999999999999 FAIL=0 SKIP=0 EXECUTED=99999999999999999999"],
  ["unrunnable-past-exact-integers", "reject", `${BASE} UNRUNNABLE=9007199254740993 TIMEOUT=0`],
  ["count-largest-exact-integer", "accept", "RUN_CONTRACT: PASS=9007199254740991 FAIL=0 SKIP=0 EXECUTED=9007199254740991 UNRUNNABLE=0 TIMEOUT=0"],
  ["four-largest-exact-integer", "legacy", "RUN_CONTRACT: PASS=9007199254740991 FAIL=0 SKIP=0 EXECUTED=9007199254740991"],
  ["inconsistent-executed", "reject", "RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=3 UNRUNNABLE=0 TIMEOUT=0"],
  ["inconsistent-legacy-executed", "reject", "RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=3"],
  ["inconsistent-timeout-above-fail", "reject", `${BASE} UNRUNNABLE=0 TIMEOUT=1`],
  ["four-trailing-blanks", "legacy", `${BASE}  \t `],
  ["four-trailing-cr", "legacy", `${BASE}\r`],
  ["six-trailing-blanks", "accept", `${BASE} UNRUNNABLE=0 TIMEOUT=0  \t `],
  ["six-trailing-cr", "accept", `${BASE} UNRUNNABLE=0 TIMEOUT=0\r`],
];

// A green worker run completes, or is held by run-parts-open: its selection is unknown (#3063).
const greenStatus = (name, sid, msg) => F.check(name, () => {
  const st = field(sid, "status");
  return st === "complete" || (st === "pending" && msg.includes("(run-parts-open)")) ? null : `status=${st} message=${F.show(msg)}`;
});

for (const [name, want, line] of LINE_ROWS) {
  cases(`k: contract line ${name}: ${want}`, () => {
    const w = fresh(`f1665-k9w-${name}`);
    const wMsg = worker(w, payload(line, "pass", 0));
    const r = fresh(`f1665-k9r-${name}`);
    const rMsg = runall(r, 0, [...ALPHA, "", results4(1, 0, 0), line].join("\n"));
    if (want === "accept") {
      greenStatus(`K9/${name}-worker-status-complete`, w, wMsg);
      is(`K9/${name}-runall-status-complete`, r, "status", "complete");
      return;
    }
    is(`K9/${name}-worker-status-pending`, w, "status", "pending");
    is(`K9/${name}-runall-status-pending`, r, "status", "pending");
    if (want === "legacy") {
      has(`K9/${name}-worker-reason-contract-legacy-shape`, wMsg, "(contract-legacy-shape)");
      has(`K9/${name}-runall-reason-contract-legacy-shape`, rMsg, "(contract-legacy-shape)");
    } else {
      has(`K9/${name}-worker-reason-contract-absent`, wMsg, "(contract-absent)");
      is(`K9/${name}-worker-outcome-withheld`, w, "run_outcome", ABSENT);
    }
  });
}

// --- L: the legacy 4-field contract and exit 77. 4 fields cannot prove UNRUNNABLE=0, so a legacy
// green run pends and points at a rebase. Exit 77 is "nothing ran", not a failure.

function legacyPending(label, sid, msg) {
  is(`${label}/status-pending`, sid, "status", "pending");
  has(`${label}/reason-contract-legacy-shape`, msg, "(contract-legacy-shape)");
  has(`${label}/message-asks-for-rebase`, msg, "rebase");
  is(`${label}/outcome-withheld`, sid, "run_outcome", ABSENT);
  is(`${label}/unrunnable-count-null-for-legacy`, sid, "unrunnable_count", ABSENT);
}

cases("l: a legacy contract without a failure pends and asks for a rebase", () => {
  const l1 = fresh("f1665-l1");
  legacyPending("L1/runall-legacy-green", l1, runall(l1, 0, GREEN4));
  const l2 = fresh("f1665-l2");
  legacyPending("L2/worker-legacy-green", l2, worker(l2, payload(contract4(5, 0, 0), "pass", 0)));
  // The pass-only allowlist vetoes `skip`; the rebase guidance still wins.
  const l3 = fresh("f1665-l3");
  legacyPending("L3/worker-legacy-skip", l3, worker(l3, payload(contract4(0, 0, 2), "skip", 77)));

  const l4 = fresh("f1665-l4");
  const m4 = worker(l4, payload(contract6(0, 0, 2, 0), "skip", 77));
  is("L4/worker-current-skip-status-pending", l4, "status", "pending");
  has("L4/worker-current-skip-reason-worker-status-veto", m4, "(worker-status-veto)");
});

cases("l: a legacy contract with a failure records the failure", () => {
  const l5a = fresh("f1665-l5a");
  runall(l5a, 1, FAIL4);
  is("L5a/runall-legacy-fail-status-pending", l5a, "status", "pending");
  is("L5a/runall-legacy-fail-outcome-fail", l5a, "run_outcome", "fail");
  is("L5a/runall-legacy-fail-last-run-failed", l5a, "last_run_failed", "true");

  const l5b = fresh("f1665-l5b");
  worker(l5b, payload(contract4(2, 1, 0), "fail", 1));
  is("L5b/worker-legacy-fail-outcome-fail", l5b, "run_outcome", "fail");
});

cases("l: exit 77 is nothing ran, exit 1 is a failed run", () => {
  const l6a = fresh("f1665-l6a");
  const m = runall(l6a, 77, ALL_SKIP);
  is("L6a/exit77-status-pending", l6a, "status", "pending");
  is("L6a/exit77-last-run-failed-false", l6a, "last_run_failed", "false");
  is("L6a/exit77-last-exit-code-77", l6a, "last_exit_code", "77");
  F.check("L6a/exit77-demotion-message-present", () => (m === NO_MESSAGE ? "no systemMessage" : null));

  const l6b = fresh("f1665-l6b");
  runall(l6b, 1, FAIL4);
  is("L6b/exit1-last-run-failed-true", l6b, "last_run_failed", "true");
  is("L6b/exit1-last-exit-code-1", l6b, "last_exit_code", "1");
});

cases("l: unrunnable_count follows the last run and is cleared by a complete one", () => {
  const l7a = fresh("f1665-l7a");
  runall(l7a, 0, UNRUN);
  is("L7a/runall-pending-unrunnable-count-2", l7a, "unrunnable_count", "2");
  const l7b = fresh("f1665-l7b");
  worker(l7b, payload(contract6(3, 0, 0, 2), "unrunnable", 0));
  is("L7b/worker-pending-unrunnable-count-2", l7b, "unrunnable_count", "2");
  const l7c = fresh("f1665-l7c");
  runall(l7c, 1, FAIL_UNRUN_ONE);
  is("L7c/runall-exit1-unrunnable-count-1", l7c, "unrunnable_count", "1");

  const l7d = fresh("f1665-l7d");
  runall(l7d, 0, UNRUN);
  runall(l7d, 0, GREEN6);
  is("L7d/complete-status", l7d, "status", "complete");
  is("L7d/complete-unrunnable-count-null", l7d, "unrunnable_count", ABSENT);
});

// --- M: the hook's side of the UNRUNNABLE accept. The accept handler reads the runtimes the hook
// recorded (CPR-SSOT), and an accept covers one run.

cases("m: a run short of a runtime records the runtime labels", () => {
  const m1a = fresh("f1665-m1a");
  runall(m1a, 0, UNRUN);
  is("M1a/runall-status-pending", m1a, "status", "pending");
  is("M1a/runall-runtimes-one-label", m1a, "unrunnable_runtimes", "Pester>=5.0");
  const m1b = fresh("f1665-m1b");
  runall(m1b, 0, UNRUN_TWO_LABELS);
  is("M1b/runall-runtimes-two-labels-in-line-order", m1b, "unrunnable_runtimes", "Pester>=5.0,uv");

  // The worker payload carries the `Missing runtimes:` line in its summary (fix-1378 U1).
  const m1c = fresh("f1665-m1c");
  worker(m1c, payload(contract6(3, 0, 0, 2), "unrunnable", 0, "Missing runtimes: Pester>=5.0 (2 files); PASS=3 FAIL=0 SKIP=0 UNRUNNABLE=2"));
  is("M1c/worker-runtimes-from-summary", m1c, "unrunnable_runtimes", "Pester>=5.0");
  is("M1c/worker-no-token-missing-files-zero", m1c, "unrunnable_missing_files", "0");

  const m1d = fresh("f1665-m1d");
  runall(m1d, 0, GREEN6);
  is("M1d/green-no-runtimes", m1d, "unrunnable_runtimes", ABSENT);
});

cases("m: a missing test file in the worker summary is recorded as a count (#2646)", () => {
  const m1e = fresh("f1665-m1e");
  worker(m1e, payload(contract6(3, 0, 0, 3), "unrunnable", 0,
    "Missing test files: 2; Missing runtimes: Pester>=5.0 (1 file); PASS=3 FAIL=0 SKIP=0 UNRUNNABLE=3"));
  is("M1e/worker-token-status-pending", m1e, "status", "pending");
  is("M1e/worker-token-missing-files", m1e, "unrunnable_missing_files", "2");
  is("M1e/worker-token-runtimes-kept", m1e, "unrunnable_runtimes", "Pester>=5.0");

  const m1f = fresh("f1665-m1f");
  worker(m1f, payload(contract6(3, 0, 0, 2), "unrunnable", 0, "Missing test files: 2; PASS=3 FAIL=0 SKIP=0 UNRUNNABLE=2"));
  is("M1f/token-only-missing-files", m1f, "unrunnable_missing_files", "2");
  is("M1f/token-only-no-runtimes", m1f, "unrunnable_runtimes", ABSENT);
});

// accepted(sid) — run_tests as the accept handler leaves it.
function accepted(sid) {
  fresh(sid);
  mark(sid, "run_tests", "complete", { completion_basis: "unrunnable-accepted" });
  mark(sid, "run_tests", "complete", { unrunnable_runtimes: "Pester>=5.0" });
  mark(sid, "run_tests", "complete", { unrunnable_accept_reason: "Pester 5 cannot be installed here" });
  return sid;
}

cases("m: the next run clears an earlier accept, whatever its outcome", () => {
  is("M2/fixture-seed-took", accepted("f1665-m2-seed"), "completion_basis", "unrunnable-accepted");
  for (const [label, exit, stdout, runtimes] of [
    ["green", 0, GREEN6, ABSENT],
    ["fail-exit1", 1, FAIL6, ABSENT],
    ["unrunnable-again", 0, UNRUN_TWO_LABELS, "Pester>=5.0,uv"],
  ]) {
    const sid = accepted(`f1665-m2-${label}`);
    runall(sid, exit, stdout);
    is(`M2/${label}-completion-basis-cleared`, sid, "completion_basis", ABSENT);
    is(`M2/${label}-accept-reason-cleared`, sid, "unrunnable_accept_reason", ABSENT);
    is(`M2/${label}-runtimes`, sid, "unrunnable_runtimes", runtimes);
  }
});

module.exports = { register };

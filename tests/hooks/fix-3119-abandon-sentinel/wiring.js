"use strict";
// Tests: hooks/lib/sentinel-patterns.js, hooks/workflow-mark.js, hooks/workflow-run-tests/demotion.js, hooks/workflow-run-tests.js, settings.json, hooks/lib/plans-artifact-registry.json, skills/run-tests/SKILL.md
// Tags: TL2, hooks, run-tests, sentinel, workflow-mark, dispatch-outcome, scope:issue-specific
// Where WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED is wired (patterns, ask rule, registry,
// workflow-mark dispatch, RNT-9) and where it is announced: dispatchUnsettledMessage names every
// unsettled stem and the sentinel, on the file route and the stdout route alike.

const fs = require("fs");
const path = require("path");
const F = require("../../lib/run-tests-outcome-fixture");
const X = require("../fix-3119-dispatch-abandon/kit");
const H = require("./handler");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { runMark, bashPayload, infoFailure } = require("../../lib/workflow-mark-output");
const { check, eq } = F;

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(F.ROOT, rel), "utf8"));
const readText = (rel) => fs.readFileSync(path.join(F.ROOT, rel), "utf8");
const text = (m) => (typeof m === "string" ? m : JSON.stringify(m));
const names = (out, stems) => () => {
  const miss = stems.concat([H.NAME]).filter((s) => !out.includes(s));
  return miss.length === 0 ? null : `missing ${F.show(miss)} in ${F.show(out.slice(0, 600))}`;
};
const sp = () => F.mod("hooks/lib/sentinel-patterns.js");

// [label, command, [RE_DQ, LOOKSLIKE_RE, isSentinel, isStrictSentinel]]
const GOOD = H.sentinel(["worker-test-runner-6", "worker-test-runner-8"]);
const PATTERN_TABLE = [
  ["well-formed, one stem", H.sentinel(["worker-test-runner-6"]), [true, true, true, true]],
  ["well-formed, two stems", GOOD, [true, true, true, true]],
  ["LOOKSLIKE: no reason, no colon", `echo "<<${H.NAME}>>"`, [false, true, true, false]],
  ["LOOKSLIKE: colon with nothing after it", `echo "<<${H.NAME}: >>"`, [false, true, true, false]],
  ["bad character ;", H.sentinel(["worker-test-runner-6"], "owner; closed"), [false, true, true, false]],
  ["bad character |", H.sentinel(["worker-test-runner-6"], "owner | closed"), [false, true, true, false]],
  ["bad character &", H.sentinel(["worker-test-runner-6"], "owner & closed"), [false, true, true, false]],
  ["bad character backtick", H.sentinel(["worker-test-runner-6"], "owner `id` closed"), [false, true, true, false]],
  ["bad character ( )", H.sentinel(["worker-test-runner-6"], "owner (closed)"), [false, true, true, false]],
  ["chained with &&", `${GOOD} && echo done`, [false, false, false, false]],
  ["chained with ;", `${GOOD}; echo done`, [false, false, false, false]],
  ["another name with the same prefix", `echo "<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED: worker-test-runner-6 ${H.REASON}>>"`, [false, false, false, false]],
];

caseBegin("sentinel-patterns-table", "hooks/lib/sentinel-patterns.js");
function sentinelPatterns() {
  check("sentinel-patterns: DQ and LOOKSLIKE are exported", () => {
    const ok = sp().RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ instanceof RegExp && sp().RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE instanceof RegExp;
    return ok ? null : "RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ / _LOOKSLIKE_RE not exported";
  });
  for (const [label, cmd, want] of PATTERN_TABLE) {
    check(`sentinel-patterns: ${label} -> [DQ, LOOKSLIKE, isSentinel, isStrictSentinel]`, () => {
      const m = sp();
      const got = [m.RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ.test(cmd), m.RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE.test(cmd), m.isSentinel(cmd), m.isStrictSentinel(cmd)];
      eq(got, want, `${F.show(cmd)}`);
    });
  }
}
caseEnd();

caseBegin("ask-rule-and-registry", "settings.json");
function askRuleAndRegistry() {
  check("settings.json asks for the sentinel and never auto-allows it", () => {
    const p = readJson("settings.json").permissions || {};
    const ask = (p.ask || []).includes(`Bash(echo "<<${H.NAME}: *>>")`);
    const allowed = (p.allow || []).some((r) => r.includes(H.NAME));
    eq([ask, allowed], [true, false], "[in ask, in allow]");
  });
  check("plans-artifact-registry has the worker-abandoned control kind", () => {
    const k = (readJson("hooks/lib/plans-artifact-registry.json").controlKinds || []).find((e) => e.kind === "worker-abandoned");
    eq(k ? [k.source, k.retention] : null, ["%WORKER%\\.abandoned", "non-plan"], "[source, retention]");
  });
}
caseEnd();

caseBegin("workflow-mark-dispatches-the-sentinel", "hooks/workflow-mark.js");
function workflowMarkDispatches() {
  const { sid, cwd, stems } = H.setup("3119-s-mark", [{ absent: true }]);
  const r = runMark(bashPayload(H.sentinel(stems), { sid, cwd }), { cwd });
  check("workflow-mark.js: a handler is registered for the sentinel", () => {
    if (!readText("hooks/workflow-mark.js").includes("dispatch-abandon-handler")) return "workflow-mark.js does not load dispatch-abandon-handler";
    if (/no handler for this sentinel/.test(r.stdout + r.stderr)) return `stdout=${F.show(r.stdout)} stderr=${F.show(r.stderr)}`;
    return null;
  });
  check("workflow-mark.js: the acceptance comes back on the normal channel and names /run-tests", () => infoFailure(r, /\/run-tests/));
  check("workflow-mark.js: the legacy (unknown owner) stem gets .abandoned", () => eq(X.abandoned(sid, stems[0]), true, "abandoned"));
}
caseEnd();

caseBegin("demotion-message-names-every-stem", "hooks/workflow-run-tests/demotion.js");
function demotionMessageNamesEveryStem() {
  const stems = ["worker-test-runner-6", "worker-test-runner-8"];
  check("dispatchUnsettledMessage(stems) names every stem and the sentinel", () => {
    const fn = F.mod("hooks/workflow-run-tests/demotion.js").dispatchUnsettledMessage;
    if (typeof fn !== "function") return "dispatchUnsettledMessage is not exported";
    return names(text(fn(stems)), stems)();
  });
}
caseEnd();

// Two legacy stems with no outcome: the owner is unknown, so nothing settles them automatically.
caseBegin("file-route-demotion-names-every-stem", "hooks/workflow-run-tests.js");
function fileRouteDemotionNamesEveryStem() {
  const { sid, stems } = H.setup("3119-s-file", [{ absent: true }, { absent: true }]);
  X.K.seedComplete(sid);
  const r = X.K.poke(sid);
  check("file route: run_tests is demoted while two stems are unsettled", () => eq(F.runTests(sid).status, "pending", "status"));
  check("file route: the demotion message names both stems and the sentinel", names(r.stdout, stems));
}
caseEnd();

caseBegin("stdout-route-names-every-stem", "hooks/workflow-run-tests.js");
function stdoutRouteNamesEveryStem() {
  const { sid, stems } = H.setup("3119-s-stdout", [{ absent: true }, { absent: true }]);
  const T1 = "tests/hooks/feature-2472-run-tests-evidence.js";
  const T2 = "tests/hooks/feature-2472-test-file-path.js";
  const stdout = `PASS: ${T1}\nPASS: ${T2}\nRUN_CONTRACT: PASS=2 FAIL=0 SKIP=0 EXECUTED=2 UNRUNNABLE=0 TIMEOUT=0\n`;
  const r = X.K.hook(sid, `bash ${F.ROOT_FWD}/tests/run-all.sh ${T1} ${T2}`, 0, stdout, F.ROOT_FWD);
  check("stdout route: a green run with unsettled stems stays pending", () => eq(F.runTests(sid).status, "pending", "status"));
  check("stdout route: the message names both stems and the sentinel", names(r.stdout, stems));
}
caseEnd();

// RNT-9 (skills/run-tests/SKILL.md) points a dispatch-unsettled settle at the demotion message,
// and no longer says a full re-run supersedes older unconsumed dispatches (detail Step 4 and 6).
caseBegin("rnt9-points-at-the-demotion-message", "skills/run-tests/SKILL.md");
function rnt9PointsAtDemotionMessage() {
  const body = readText("skills/run-tests/SKILL.md");
  const start = body.search(/^RNT-9\./m);
  const end = body.search(/^RNT-10\./m);
  const rnt9 = start >= 0 && end > start ? body.slice(start, end) : "";
  check("RNT-9: the section is found", () => (rnt9 !== "" ? null : "RNT-9 .. RNT-10 not found"));
  check("RNT-9: dispatch-unsettled follows the demotion message", () => {
    return /dispatch-unsettled/.test(rnt9) && /demotion message/i.test(rnt9) ? null : "RNT-9 names no dispatch-unsettled pointer to the demotion message";
  });
  check("RNT-9: a full re-run is no longer said to supersede older unconsumed dispatches", () => {
    return /supersedes[^.\n]*older unconsumed dispatches/i.test(rnt9) ? "RNT-9 still says the full re-run supersedes older unconsumed dispatches" : null;
  });
}
caseEnd();

module.exports = {
  sentinelPatterns, askRuleAndRegistry, workflowMarkDispatches, demotionMessageNamesEveryStem,
  fileRouteDemotionNamesEveryStem, stdoutRouteNamesEveryStem, rnt9PointsAtDemotionMessage,
};

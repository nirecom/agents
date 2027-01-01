"use strict";
// The calibration offer, then the payload and the commands of one test-runner dispatch.

const F = require("../../../../bin/lib/skill-driver/frame");
const { publishPayload } = require("../../../../bin/lib/skill-driver/worker-payload");
const { nobodyAnswers } = require("../../../../bin/lib/procedure-steps/lib/interactive");
const { workers } = require("../../../../hooks/lib/worker-dispatch-registry");
const split = require("./split");

const { step, run, cont, tool, sentinel, line, parseKv, need, oneLine } = F;
const SCRIPTS = "skills/run-tests/scripts";
const WORKER = "test-runner";
const SPEC = workers[WORKER].payloadSpec;
const DEFAULT_TIME_TESTS = 10;
const FOREGROUND_MAX_SECONDS = 570;

const probe = (c, s) => parseKv(c.cli(`${SCRIPTS}/probe-calibration.sh`, ["--cwd", s.cwd, "--session", c.sid]).out);
const convey = (notice) => [line("NOTICE", notice), step("Tell the user NOTICE in CONV_LANG, with commands and paths verbatim, and write no record of it.")];

// offer(c, s) -> the calibration question when it is due, else the dispatch. s.tests null is every test.
function offer(c, s) {
  const p = probe(c, s);
  if (p.decision !== "ask" && p.decision !== "notice") return dispatch(c, s);
  if (p.decision === "ask" && !nobodyAnswers()) {
    const mark = c.cli(`${SCRIPTS}/mark-calibration-asked.sh`, ["--session", c.sid]);
    if (mark.code === 0 && parseKv(mark.out).first === "yes") {
      c.save({ ...s, phase: "calibrate", estimate: /^[0-9]+$/.test(p.estimate || "") ? p.estimate : "" });
      return c.ask("run-tests.calibrate", { question: "Calibrate max lanes per host for this machine now?", options: ["Calibrate now (long-running)", "Not now"] },
        [convey(p.notice), c.then("calibrate", "--result calibrate|defer", "Pass the answer, and defer when there is none")]);
    }
  }
  return dispatch(c, s, convey(p.notice));
}

function calibrate(c) {
  const s = c.load();
  need(s.phase === "calibrate", "no calibration was offered; begin again at --at start");
  if (c.result === "verify") return verify(c, s);
  if (c.result === "defer") {
    const r = c.cli(`${SCRIPTS}/answer-calibration.sh`, ["defer", "--cwd", s.cwd, "--session", c.sid]);
    return dispatch(c, s, r.code === 0 ? [] : [step(`Say that the "not now" could not be recorded (exit ${r.code}).`)]);
  }
  const about = s.estimate ? ` (about ${s.estimate} min)` : "";
  return c.answer("run", [
    run(sentinel("WORKFLOW_NEXT_STEP_PAUSE", "[for=run_tests] run-tests calibration")),
    step(`Show in CONV_LANG: calibrating max lanes per host${about}; measuring now, please wait.`),
    step("Run the next line with Bash run_in_background: true and wait for its completion notice."),
    cont(tool(`${SCRIPTS}/answer-calibration.sh`, "calibrate", { "--cwd": s.cwd, "--session": c.sid })),
    run(sentinel("WORKFLOW_NEXT_STEP_RESUME", "run-tests calibration done")),
    step("Show its exit code with the last output lines; the exit code alone never proves that the new value applies."),
    c.then("calibrate", "--result verify"),
  ]);
}

function verify(c, s) {
  const p = probe(c, s);
  const now = `source=${p.source || "unknown"} max_lanes=${p.max_lanes || ""} os_match=${p.os_match || ""}`;
  return dispatch(c, s, [step(p.source === "measured" && p.os_match === "yes"
    ? `Say that the run uses the measured value: ${now}.`
    : `Tell the user the actual ${now} (a record of another OS stays measured), and that the run goes on at that value; never calibrate again.`)]);
}

function timeoutFor(c, tests) {
  const { max } = SPEC.timeout_seconds;
  if (tests === null) return max;
  const tl3 = c.cli("bin/get-config-var", ["--is-off", "RUN_TL3", "off"]).code !== 0;
  return tl3 || tests.length > DEFAULT_TIME_TESTS ? Math.min(600 + 60 * tests.length, max) : undefined;
}

// dispatch(c, s, before, own, mode): own is what only this dispatch changes: {tests, lanes, timeout_seconds}.
// mode is the one of split.plan. Whatever was left of an earlier split is given up here.
function dispatch(c, s, before = [], own = {}, mode = "replace") {
  const tests = own.tests || s.tests;
  const plan = tests && split.plan(c, s.cwd, tests, mode);
  const base = { ...s, split: undefined, cut: mode === "add" ? s.cut : undefined };
  const dropped = s.split && mode === "add" && split.unrunTests(c.sid).some((p) => !tests.includes(p))
    ? [step("Parts of the earlier split never ran. Their tests stay open, and rerun-list prints them once this run is settled.")] : [];
  if (plan && plan.parts.length > 1) {
    const sp = { ...plan, at: 0, statuses: [], lanes: own.lanes, timeout_seconds: own.timeout_seconds };
    return sendPart(c, { ...base, cut: true, split: sp }, plan.parts[0], own, [before, dropped]);
  }
  // After a cut the repeat without tests must not bring back the whole selection, which no dispatch holds.
  return send(c, base.cut ? { ...base, tests } : base, plan ? plan.parts[0] : tests, own, [before, dropped]);
}

// sendPart(c, s, tests, own, before): dispatches these tests as the part s.split.at.
function sendPart(c, s, tests, own, before = []) {
  const sp = { ...s.split, sent: tests };
  return send(c, { ...s, split: sp }, tests, own, [split.lineOf(sp), before]);
}

function send(c, s, tests, own, before) {
  const seconds = own.timeout_seconds || timeoutFor(c, tests);
  const payload = { cwd: s.cwd, ...(tests && { test_args: tests }), ...(own.lanes && { lanes: own.lanes }), ...(seconds && { timeout_seconds: seconds }) };
  const command = publishPayload(c, WORKER, () => payload);
  c.save({ ...s, phase: "dispatched" });
  const read = [step("Read the YAML by RNT-8."), c.then("settle", "--result <its status>")];
  if (!seconds || seconds <= FOREGROUND_MAX_SECONDS) return c.answer("run", [before, run(command), read]);
  return c.answer("run", [before,
    run(sentinel("WORKFLOW_NEXT_STEP_PAUSE", "[for=run_tests] the test-runner worker runs in the background")),
    step("Run the next line with Bash run_in_background: true and wait for its completion notice; its output file is no evidence of the result."),
    cont(command),
    run(sentinel("WORKFLOW_NEXT_STEP_RESUME", "the test-runner worker ended")),
    run(tool(`${SCRIPTS}/show-dispatch-outcome.sh`, { "--session": c.sid })),
    read,
    c.then("settle", "--result absent|untrusted|scan-failed", "When an OUTCOME is not present, show its OUTCOME_REASON and run")]);
}

function again(c) {
  const s = c.load();
  need(["dispatched", "settled"].includes(s.phase), "nothing was dispatched yet; begin again at --at start");
  const own = c.input === undefined ? {} : c.json("the fields to change: tests, lanes, timeout_seconds");
  if (own.tests !== undefined) {
    own.tests = require("./select").testPaths(own.tests);
    need(own.tests.length > 0, "tests must hold 1 or more paths");
  }
  for (const key of ["lanes", "timeout_seconds"]) {
    const { min, max } = SPEC[key];
    need(own[key] === undefined || (Number.isInteger(own[key]) && own[key] >= min && own[key] <= max), `${key} must be a whole number from ${min} to ${max}, not ${oneLine(own[key])}`);
  }
  return s.split && !own.tests ? repeatPart(c, s, own) : dispatch(c, s, [], own, "add");
}

function repeatPart(c, s, own) {
  const sp = s.split;
  if (split.hasRest(sp) && !split.isValid(c, sp)) return giveUp(c);
  split.holdUnsettled(c);
  return sendPart(c, s, sp.sent, { lanes: own.lanes || sp.lanes, timeout_seconds: own.timeout_seconds || sp.timeout_seconds });
}

// giveUp(c): the record of a split is not the one it wrote, so nobody can tell which of its tests still have to run.
const giveUp = (c) => c.answer("run", [
  step("Dispatch no further part of this split: the record of its tests was replaced, reset or closed by another run."),
  c.then("start", "", "Select the tests again:")]);

module.exports = { offer, calibrate, again, sendPart, giveUp };

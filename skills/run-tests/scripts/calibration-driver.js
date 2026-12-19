#!/usr/bin/env node
"use strict";
// RNT-6a calibration offer (#3275). Runs the read-only probe-calibration.sh and the session
// mark-calibration-asked.sh itself; the long-running calibrate verb and the PAUSE / RESUME
// sentinels are RUN= lines the model runs (the hook observes the sentinels).
// Usage: calibration-driver.js --cwd <dir> --session <sid> [--answer calibrate|defer --estimate <min>] [--phase verify] [--no-ask]
// --no-ask: AskUserQuestion is unavailable (non-interactive: claude -p, /loop, subagents).
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { formatContract, formatLines, formatRunLine, percentEncode, RUN_LINES_RULE } = require("../../../bin/workflow/lib/directive-output");
const { parseFlags, isSession, quotablePath } = require("../../../bin/workflow/lib/directive-args");

const SCRIPTS = __dirname.replace(/\\/g, "/");
const ROOT = '"$AGENTS_MAIN_ROOT';
const PAUSE = 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: [for=run_tests] run-tests calibration>>"';
const RESUME = 'echo "<<WORKFLOW_NEXT_STEP_RESUME: run-tests calibration done>>"';
const ASK_ID = "run-tests.calibrate";
const OPTIONS = "calibrate now (long-running) | not now";
const TO_RNT7 = "RNT-6a is settled; go to RNT-7";
const noQuote = (s) => String(s).replace(/'/g, "’").replace(/[\r\n]+/g, " ");

// runScript(name, args) -> {status, kv} from one of the sibling bash scripts; its stdout is data.
function runScript(name, args) {
  const r = spawnSync("bash", [path.posix.join(SCRIPTS, name), ...args], { encoding: "utf8", timeout: 60000 });
  const kv = {};
  for (const line of String(r.stdout || "").replace(/\r/g, "").split("\n")) {
    const i = line.indexOf("=");
    if (i > 0 && !(line.slice(0, i) in kv)) kv[line.slice(0, i)] = line.slice(i + 1);
  }
  return { status: r.status, kv };
}

const done = (hint, reason) => formatContract({ action: "done", hint: noQuote(TO_RNT7 + ". " + hint), reason });
const noticeHint = (notice) => "Convey this notice to the user in CONV_LANG, keeping commands and paths verbatim, and write no record: " + notice;

function start(o) {
  const p = runScript("probe-calibration.sh", ["--cwd", o.cwd, "--session", o.session]).kv;
  if (p.decision === "ask" && !o.noAsk) {
    const m = runScript("mark-calibration-asked.sh", ["--session", o.session]);
    if (m.status === 0 && m.kv.first === "yes") {
      const est = /^[0-9]+$/.test(p.estimate || "") ? p.estimate : "";
      const again = `node ${ROOT}/skills/run-tests/scripts/calibration-driver.js" --cwd "${o.cwd}" --session ${o.session}`;
      const hint = "Convey the notice below in CONV_LANG, keeping commands and paths verbatim, then ask with AskUserQuestion (ASK_ID, QUESTION and OPTIONS_DISPLAY are percent-encoded): calibrate now (long-running) or not now. " +
        `Then run ${again} --answer calibrate${est ? " --estimate " + est : ""}, or on not now or no answer ${again} --answer defer. Notice: ` + p.notice;
      return formatLines([["ACTION", "ask_user"], ["ASK_ID", ASK_ID],
        ["QUESTION", percentEncode("Calibrate max lanes per host for this machine now?")],
        ["OPTIONS_DISPLAY", percentEncode(OPTIONS)], ["NEXT_HINT", "'" + noQuote(hint) + "'"], ["REASON", "'calibration-ask'"]]);
    }
    return done(noticeHint(p.notice), "calibration-notice");
  }
  if (p.decision === "ask" || p.decision === "notice") return done(noticeHint(p.notice), "calibration-notice");
  return done("No calibration offer (" + (p.reason || "probe-unavailable") + ").", "calibration-none");
}

function calibrate(o) {
  const run = [PAUSE, `bash ${ROOT}/skills/run-tests/scripts/answer-calibration.sh" calibrate --cwd "${o.cwd}" --session ${o.session}`, RESUME];
  const wait = o.estimate ? "Calibrating max lanes per host (about " + o.estimate + " min). Measuring now; please wait." : "Calibrating max lanes per host. Measuring now; please wait.";
  const hint = RUN_LINES_RULE + " Before the second line show, in CONV_LANG: " + wait +
    " Run the second line with Bash run_in_background and wait for its completion notice. On completion, failure or interruption run the third line, then show the exit code with the last output lines." +
    ` Then run node ${ROOT}/skills/run-tests/scripts/calibration-driver.js" --cwd "${o.cwd}" --session ${o.session} --phase verify; the exit code alone never proves the new value applies.`;
  return formatContract({ action: "run", hint: noQuote(hint), reason: "calibration-calibrate", extraLines: run.map((c) => formatRunLine(c).trimEnd()) });
}

function defer(o) {
  const r = runScript("answer-calibration.sh", ["defer", "--cwd", o.cwd, "--session", o.session]);
  return done(r.status === 0 ? "Calibration deferred (not now)." : "Recording the not now answer failed (exit " + r.status + "); continue without it.", "calibration-defer");
}

function verify(o) {
  const p = runScript("probe-calibration.sh", ["--cwd", o.cwd, "--session", o.session]).kv;
  const src = "source=" + (p.source || "unknown") + " max_lanes=" + (p.max_lanes || "") + " os_match=" + (p.os_match || "");
  if (p.source === "measured" && p.os_match === "yes") {
    return done("Say the run uses the measured max_lanes=" + p.max_lanes + "; keep the payload unchanged. (" + src + ")", "calibration-measured");
  }
  return done("Report the actual " + src + " to the user (an OS-mismatched record stays measured), say the run continues at that effective value, never retry, and keep the payload unchanged.", "calibration-unchanged");
}

function usage(msg) {
  process.stderr.write("calibration-driver.js: " + msg + "\n");
  process.exit(2);
}

function main(argv) {
  const o = parseFlags(argv, {
    valued: { "--cwd": "cwd", "--session": "session", "--answer": "answer", "--phase": "phase", "--estimate": "estimate" },
    bool: { "--no-ask": "noAsk" },
  });
  if (!o) usage("unknown flag, missing value or repeated flag");
  if (!isSession(o.session)) usage("--session must match [A-Za-z0-9][A-Za-z0-9._-]*");
  o.cwd = quotablePath(o.cwd);
  if (!o.cwd) usage("--cwd is missing or carries a quote, $, backtick, ! or line break");
  if (o.answer !== undefined && !["calibrate", "defer"].includes(o.answer)) usage("--answer must be calibrate or defer");
  if (o.phase !== undefined && o.phase !== "verify") usage("--phase must be verify");
  if (o.answer !== undefined && o.phase !== undefined) usage("give --answer or --phase, not both");
  if (o.estimate !== undefined && !/^[0-9]{1,5}$/.test(o.estimate)) usage("--estimate must be whole minutes");
  let out;
  if (o.answer === "calibrate") out = calibrate(o);
  else if (o.answer === "defer") out = defer(o);
  else if (o.phase === "verify") out = verify(o);
  else out = start(o);
  process.stdout.write(out);
}

main(process.argv.slice(2));

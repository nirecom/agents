#!/usr/bin/env node
"use strict";
// /session-close as directives (#3331). Every call takes --session <sid>.
//   --at start | finalize --result done | gate --result complete|failed | regate | bodies
// start -> [finalize -> gate -> (regate -> gate)...] -> bodies -> the remaining steps. A report that is already
// registered sends start to the findings, so an interrupted close is resumed by the same call.
// bin/session-close-complete.js alone marks the steps, and it reads the reader's own Bash calls in the transcript:
// the commands of the remaining steps are printed, never run here.

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");
const R = require("../../../bin/lib/skill-driver/release");
const { planPath } = require("../../../bin/lib/skill-driver/planning");
const { printedDispatch } = require("../../../bin/lib/skill-driver/worker-payload");
const { sessionIssues } = require("../../../bin/lib/pm-notify/record");
const { REPORT_KIND, FINDINGS_KIND } = require("../../../hooks/lib/verbatim-display/registry");
const { hasUnreleasedParts, unreleasedMessage } = require("../../../hooks/workflow-state/release-parts");
const { settle } = require("./session-close-driver/release-part-settle");

const { step, run, cont, tool, need, stop, blocked } = F;
const PM_STATE = "bin/pm-state";
const DISPLAY = "bin/verbatim-display";
const OUTCOME = "bin/issue-close-write-outcome.js";
const SCRIPTS = "skills/session-close/scripts";
const EMISSION = "skills/_shared/final-report-emission.md";
const YIELD_DOC = "skills/session-close/gate-yield.md";
const ASK_END = "release-part.end";
const ENV_FILE ="final-report-env.json";
const STATUSES = ["none", "unreadable", "unshown", "undecidable", "shown"];

const report = (detail, severity = "warning") => run(tool("bin/supervisor-report", { "--categories": "workflow", "--severity": severity, "--detail": detail, "--reporter": "session-close" }));

function phaseIs(c, phase, why) {
  need(c.load().phase === phase, `${why}; begin again at --at start`);
}

// displayStatus(c, kind) -> one of STATUSES; the CLI exits 3 for a body that is absent or still to be shown.
function displayStatus(c, kind) {
  const r = c.cli(DISPLAY, ["status", "--session", c.sid, "--kind", kind]);
  const status = (/^STATUS=(\S+)/m.exec(r.out) || [])[1];
  need(STATUSES.includes(status), F.whyOf(DISPLAY, r));
  return status;
}

const findings = (c) => [
  step(`When the next command fails, follow the (corrupt) row of ${YIELD_DOC}, then return to --at start.`),
  run(tool("bin/session-close-render-sc7.js", "--session", c.sid)),
  step(`Repeat it per ${EMISSION}, <name> = ${FINDINGS_KIND}, until RESULT=BODY or RESULT=NONE.`),
  c.then("bodies"),
];

const render = (c) => [
  step("When the next command fails, show its stderr to the user and end the turn; the step stays open."),
  run(tool("bin/render-final-report.js", "--session", c.sid)),
  step(`Repeat it per ${EMISSION}, <name> = ${REPORT_KIND}, until RESULT=BODY; do not show the body yet.`),
  findings(c),
];

function refuseUnderPm(c) {
  const r = c.cli(PM_STATE, ["show", "--session", c.sid]);
  need(r.code === 0, F.whyOf(PM_STATE, r));
  const state = F.parseInput(r.out, `the answer of ${PM_STATE}`);
  need(F.isObject(state) && "pm" in state, `${PM_STATE} printed no known answer`);
  if (state.pm !== null) stop("this session belongs to a PM; a PM session is not closed here");
}

function envLines(c, route) {
  if (route === "pull_request") {
    if (!R.controlJson(c.sid, ENV_FILE)) stop(`${ENV_FILE} is missing; /worktree-end must run first`);
    return [];
  }
  return [run(tool("bin/session-close-build-env.js", `--${route}`, "--session", c.sid))];
}

function start(c) {
  c.save({ phase: "none" });
  need(process.env.AGENTS_MAIN_ROOT, "AGENTS_MAIN_ROOT is not set");
  refuseUnderPm(c);
  const state = R.partsState(c);
  if (hasUnreleasedParts(state)) stop(`${unreleasedMessage(state)}. Let the user choose with AskUserQuestion, metadata.source=${ASK_END}`);
  if (!["none", "unreadable"].includes(displayStatus(c, REPORT_KIND))) {
    c.save({ phase: "report" });
    return c.answer("run", findings(c));
  }
  const route = R.route(c);
  const head = [envLines(c, route), run(tool("bin/supervisor-write-alert", { "--session-id": c.sid, "--set-alert-eligible-phase": "post_final_report_window" }))];
  const list = R.issues(c);
  const skipped = (flag, why, severity) => {
    const refs = JSON.stringify(list.map(({ number, repo }) => (repo ? { number, repo } : number)));
    return [run(tool(OUTCOME, flag, refs, R.controlFile(c.sid, "issue-close-outcome.json"))), report(why, severity)];
  };
  let settled;
  if (route === "wf-meta") settled = skipped("--wf-meta", "planning-only session: no issue was closed, the PR fields of the env JSON are empty", "notice");
  else if (c.cli("bin/is-github-dotcom-remote", []).code !== 0) settled = skipped("--non-github", "the remote is not GitHub: no issue was closed");
  else if (list.length === 0) settled = run(tool(OUTCOME, "--session", c.sid, "--empty"));
  else {
    const split = settle(c, state, list);
    if (split && !split.close) {
      c.save({ phase: "report" });
      return c.answer("run", [head, split.body, render(c)]);
    }
    c.save({ phase: "finalize" });
    return c.answer("run", [head, split ? split.body : [], step("Invoke /issue-close-finalize --from-session via the Skill tool."),
      c.then("finalize", "--result done", "When it ends, with failures too, run")]);
  }
  c.save({ phase: "report" });
  return c.answer("run", [head, settled, render(c)]);
}

function dispatchGate(c, before = []) {
  const gate = printedDispatch(c, "session-close-gate", ({ plansDir }) => ({ session_id: c.sid, plans_dir: plansDir, artifact_dir: plansDir }));
  c.save({ phase: "gate" });
  return c.answer("run", [before, gate, c.then("gate", "--result <the worker's status>")]);
}

function finalize(c) {
  phaseIs(c, "finalize", "no issue close was asked for");
  const file = R.controlFile(c.sid, "issue-close-outcome.json");
  return dispatchGate(c, fs.existsSync(file) ? [] : [
    run(tool(OUTCOME, "--fallback", planPath(c.sid, "INTENT_MD"), file)),
    report("/issue-close-finalize wrote no outcome; a fallback outcome was written"),
  ]);
}

function gate(c) {
  phaseIs(c, "gate", "no gate worker was dispatched");
  c.save({ phase: "none" });
  if (c.result === "failed") {
    return c.answer("stop", [report("the session-close-gate worker failed"), step("Tell the user to run /session-close again.")],
      { reason: "the session-close-gate worker failed", hint: F.HALT_HINT });
  }
  const { gate_action: action } = R.controlJson(c.sid, "session-close-gate.json") || blocked("the gate worker wrote no session-close-gate.json");
  if (action === "yield") {
    c.save({ phase: "yield" });
    return c.answer("run", [step(`The gate yields; render no Final Report yet. Launch the pending reviews per ${YIELD_DOC}.`),
      c.then("regate", "", "After every launched review has finished, run")]);
  }
  need(action === "proceed", "session-close-gate.json holds no known gate_action");
  c.save({ phase: "report" });
  return c.answer("run", render(c));
}

function regate(c) {
  phaseIs(c, "yield", "the gate did not yield");
  return dispatchGate(c);
}

function notify(c) {
  const refs = R.issues(c);
  return [
    R.pmRecords(c, "session-close", refs.length > 0 ? refs : sessionIssues(c.sid)),
    step("Send them and every pending notification per skills/_shared/pm-notify.md; a failure does not stop you."),
    cont(tool("bin/pm-notify", "close")), step("Show the lines it prints to the user as they are."),
  ];
}

const remaining = (c, last) => [
  step("Skip a step below whose result is already in this conversation."),
  step("When the next command exits 3, go back to --at start."),
  run(tool(`${SCRIPTS}/close-alert-phase.sh`, c.sid, (R.controlJson(c.sid, ENV_FILE) || {}).NOTES_BACKUP_PATH || "")),
  notify(c),
  cont(tool("bin/pm-instructions", "--timing", "after-final-report")),
  step("Follow what it prints; when it fails, show its stderr."),
  cont(tool("bin/worktree-notes-triage.js", "resolve", { "--caller": "session-close", "--session-id": c.sid })),
  step(`Follow skills/_shared/notes-promotion.md with the arguments --caller session-close --session-id ${c.sid}`),
  step("When the next command exits 3, do what its stderr lists and run it again; on another failure, show its stderr to the user and end the turn."),
  run(tool("bin/session-close-complete.js", "--session", c.sid)),
  last,
];

function bodies(c) {
  phaseIs(c, "report", "no Final Report was rendered");
  const status = { [REPORT_KIND]: displayStatus(c, REPORT_KIND), [FINDINGS_KIND]: displayStatus(c, FINDINGS_KIND) };
  // Unreadable findings do not block: a session that owes none never rewrites their file, and close-marks.js ignores it.
  need(!["none", "unreadable"].includes(status[REPORT_KIND]), "no readable Final Report is registered; begin again at --at start");
  const owed = Object.keys(status).filter((k) => ["unshown", "undecidable"].includes(status[k]));
  const show = `the registered body of ${owed.join(", then ")} in one last message per ${EMISSION}`;
  if (Object.values(status).includes("unshown")) {
    return c.answer("run", [c.then("start", "", "When the turn resumes, run"), step(`Now show ${show}, and end the turn.`)]);
  }
  return c.answer("run", remaining(c, owed.length > 0 ? step(`Then show ${show}.`) : []));
}

F.runDriver({
  name: "session-close",
  file: `${SCRIPTS}/session-close-driver.js`,
  points: {
    start: { run: start },
    finalize: { results: ["done"], run: finalize },
    gate: { results: ["complete", "failed"], run: gate },
    regate: { run: regate },
    bodies: { run: bodies },
  },
}, process.argv.slice(2));

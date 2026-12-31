#!/usr/bin/env node
"use strict";
// /get-release-approval as directives (#3331). Every call takes --session <sid>.
//   --at start | pm --result ok|conventional|not-ok | gate --result yes|no | tl4 --result answered
//   --at present --result presented [--input <JSON {reason}>, direct path only]
//   --at reproduction --result script --input <JSON {script}> | --result waive
//   --at waive --result approve --input <JSON {reason}> | --result deny
//   --at web-merge --result merged|closed|error|already-running|timeout
// Only --at present prints the approval sentinel, and only in the phase "present"; every other point leaves it closed.

const F = require("../../../bin/lib/skill-driver/frame");
const A = require("../../../bin/lib/procedure-steps/user-verified/approval");
const { getClosesIssues } = require("../../../hooks/workflow-state/session-facts");

const { step, run, cont, line, tool, quoted, relay, parseKv, whyOf, need, stop, isText, oneLine } = F;
const NEXT_STEP = "bin/workflow/next-step";
const PM_DESTINATION = "bin/pm-destination";
const ROUTE = "bin/session-close-detect-route.js";
const EVIDENCE = "bin/workflow/reproduction-evidence";
const WAIT = "skills/get-release-approval/scripts/wait-web-merge.sh";
const OWN_REASONS = ["user_verification", "web-merge-pending", "web-merge-not-ready"];
const WEB_MERGE_STOPS = {
  closed: "the PR was closed without merge",
  error: "the web-merge wait failed; surface its stderr",
  "already-running": "another web-merge wait of this session is running; end the turn, its completion notice goes on",
  timeout: "the web-merge polling ended; tell the human in the conversation language that any message after the merge resumes the flow, and end the turn",
};

const reasonOfStep = (kv) => (/^["']?([\w-]+)/.exec(kv.REASON || "") || ["", ""])[1];
const show = (kv) => kv.PREFLIGHT_REASON || `PREFLIGHT=${kv.PREFLIGHT}`;
const halted = (c, reason, body) => c.answer("stop", body, { reason, hint: F.HALT_HINT });

// phaseIs(c, phases, why) -> the state when it is in one of the phases, else blocked.
function phaseIs(c, phases, why) {
  const s = c.load();
  need(phases.includes(s.phase), `${why}; begin again at --at start`);
  return s;
}

function start(c) {
  c.save({ phase: "none" });
  const next = c.cli(NEXT_STEP, ["--session", c.sid]);
  need(next.code === 0, whyOf(NEXT_STEP, next));
  const reason = reasonOfStep(parseKv(next.out));
  need(reason, `${NEXT_STEP} printed no REASON`);
  if (!OWN_REASONS.includes(reason)) {
    return halted(c, `the current step is ${reason}, not the release approval`, [step("Emit no sentinel; run next-step --session and follow its ACTION.")]);
  }
  const dest = c.cli(PM_DESTINATION, ["--session", c.sid]);
  const { DESTINATION } = parseKv(dest.out);
  if (dest.code === 0 && DESTINATION === "none") return preflight(c, {});
  if (DESTINATION !== "ask" && !(dest.code === 0 && DESTINATION === "pm")) stop(whyOf(PM_DESTINATION, dest));
  c.save({ phase: "pm" });
  return c.answer("run", [
    step(`Write {"pr": <the PR number>} to a scratchpad file, then run: ${tool("bin/procedure-steps", "pm-pre-pr-contact", { "--at": "start", "--session": c.sid, "--result": "user-verified" })} --input <that file>`),
    step("Follow what that procedure prints until the PM's verdict is recorded; conventional counts only after the user selected Allow in the WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN dialog."),
    c.then("pm", "--result ok|conventional|not-ok"),
  ]);
}

function pm(c) {
  const s = phaseIs(c, ["pm", "gap", "waive"], "no PM review is awaited");
  need(s.phase === "pm" || s.pm, "no PM reviewed this release; begin again at --at start");
  c.save({ phase: "none" });
  if (c.result === "not-ok") stop("the PM did not approve: fix, commit, then begin again at --at start");
  return preflight(c, { pm: c.result });
}

function preflight(c, { pm: reviewed }) {
  const { kv, rc, cats, notes, open } = A.readPreflight(c.cli(A.PREFLIGHT, ["--session", c.sid]));
  const s = { rc, cats, notes, pm: reviewed, merged: kv.PREFLIGHT === "merged_on_web", number: kv.PR_NUMBER };
  if (/^web_merge_/.test(kv.PREFLIGHT)) return webMerge(c, s, kv);
  if (kv.PREFLIGHT === "blocked") {
    if (/bug-fix session/.test(show(kv))) return gap(c, s, kv);
    return halted(c, show(kv), quoted(open, "THIS_PR_OPEN"));
  }
  need(kv.PREFLIGHT === "ok" || s.merged, `the preflight answered ${kv.PREFLIGHT}, which this skill has no branch for`);
  const d = A.decide(kv.RUN_TL4, s);
  return d.ask ? askCategories(c, s, d.ask) : present(c, s, d.before);
}

function askCategories(c, s, asked) {
  c.save({ ...s, phase: asked === "gate" ? "gate" : "tl4" });
  const { id, ...texts } = A.QUESTIONS[asked](s);
  if (asked === "gate") return c.ask(id, texts, [c.then("gate", "--result yes|no", "Pass the answer")]);
  return c.ask(id, texts, [asked === "multi" && step("Ask it as one multi-select question."),
    step("After the answer, for each category below that the user did not confirm:"), A.logSteps(s.cats), c.then("tl4", "--result answered")]);
}

function gate(c) {
  const s = phaseIs(c, ["gate"], "the question about the gate is not open");
  c.save({ phase: "none" });
  if (c.result === "no") stop("the verification gate could not run and the user did not go on");
  return present(c, s, []);
}

const tl4 = (c) => present(c, phaseIs(c, ["tl4"], "no question about a risk category is open"), []);

// A bootstrap push has the route pull_request and no PR yet, so it is presented as the direct path is.
function isDirect(c, s) {
  const r = c.cli(ROUTE, ["--session", c.sid]);
  need(r.code === 0, whyOf(ROUTE, r));
  const route = parseKv(r.out).ROUTE;
  need(["pull_request", "direct", "wf-meta"].includes(route), `${ROUTE} printed no known route`);
  return route !== "pull_request" || !s.number;
}

function present(c, s, before) {
  const then = (rest) => c.then("present", `--result presented${rest}`);
  if (isDirect(c, s)) {
    c.save({ ...s, phase: "present", direct: true });
    return c.answer("judge", [before, A.noteLines(s), step("Write one line that sums up what will be committed and pushed, without the character >."),
      then(' --input <scratchpad file with JSON {"reason": "<that line>"}>')]);
  }
  const r = c.cli(A.PR_LINK, ["--session", c.sid]);
  const pr = A.prLineOf(r.out);
  if (!pr) {
    c.save({ phase: "none" });
    return halted(c, A.NO_PR_LINE, [quoted(r.out || r.err, "GUIDANCE"), step(A.NO_PR_LINE_HINT)]);
  }
  const url = pr.split(/\s+/)[1];
  c.save({ ...s, phase: "present", reason: s.merged ? `${url} merged via web UI` : `${url} \u2014 approving merge to main` });
  return c.answer("judge", [before, A.presentation(s, pr), then("")]);
}

function presented(c) {
  const s = phaseIs(c, ["present"], "nothing was presented for approval");
  if (!s.direct) return c.answer("run", A.echoBody(s.reason));
  const reason = oneLine(A.reasonOf(c.json('JSON {"reason": "<summary>"}')));
  need(!reason.includes(">"), "the reason must not hold the character >; rewrite it and run --at present again");
  return c.answer("run", A.echoBody(reason));
}

const rerun = (c, s, before) => (s.pm ? c.then("pm", `--result ${s.pm}`, before) : c.then("start", "", before));

function gap(c, s, kv) {
  c.save({ ...s, phase: "gap" });
  return c.answer("judge", [
    step("Write the reproduction steps to a scratchpad .sh that exits 0 when the bug no longer reproduces and non-zero when it does."),
    c.then("reproduction", '--result script --input <scratchpad file with JSON {"script": "<its path>"}>'),
    c.then("reproduction", "--result waive", "When no reproduction is possible, run instead"),
  ], { reason: show(kv) });
}

function reproduction(c) {
  const s = phaseIs(c, ["gap", "waive"], "no reproduction gap is open");
  if (c.result === "waive") {
    c.save({ ...s, phase: "waive" });
    return c.ask("reproduction-evidence.waive", {
      question: "This bug fix has no reproduction run after the fix. Release it without one, for the reason shown?",
      options: ["Approve the waiver", "Deny"],
    }, [step("Show the reason why no reproduction is possible with the question."),
      c.then("waive", '--result approve --input <scratchpad file with JSON {"reason": "<that reason>"}>', "On approval run"),
      c.then("waive", "--result deny", "On Deny run")]);
  }
  const { script } = c.json('JSON {"script": "<path>"}');
  need(isText(script), "the input needs script");
  return c.answer("run", [
    run(tool(EVIDENCE, "run", { "--session": c.sid, "--script": script.replace(/\\/g, "/") })),
    rerun(c, s, "On exit 0 run"),
    step("On another exit: go back to the fix, or take the waiver; never rewrite the script to make it pass."),
  ]);
}

function waive(c) {
  const s = phaseIs(c, ["waive"], "the waiver was not asked for");
  if (c.result === "deny") {
    c.save({ phase: "none" });
    stop("the user denied the release without a reproduction run");
  }
  const reason = A.reasonOf(c.json('JSON {"reason": "<why no reproduction is possible>"}'));
  return c.answer("run", [run(F.sentinel("WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED", reason)),
    run(tool(EVIDENCE, "disclose", { "--session": c.sid })), rerun(c, s)]);
}

function merged(c) {
  let issues = [];
  let unread = "";
  try {
    issues = getClosesIssues(c.sid, { plansDir: c.plansDir });
  } catch (e) {
    unread = e.message;
  }
  return c.answer("run", [
    unread && step(`Tell the user that the PM was not notified: closes_issues cannot be read (${unread}).`),
    issues.map(({ number, repo }) => cont(tool("bin/pm-notify", "record", { "--point": "merge", "--issue": `${repo || ""}#${number}` }))),
    issues.length > 0 && step("Send them per skills/_shared/pm-notify.md; a failure does not stop you."),
    step(`Then run: ${tool(NEXT_STEP, "--session", c.sid)} and follow its ACTION.`),
  ]);
}

function webMerge(c, s, kv) {
  if (kv.PREFLIGHT === "web_merge_done") return merged(c);
  if (kv.PREFLIGHT !== "web_merge_pending") {
    need(["web_merge_closed", "web_merge_blocked"].includes(kv.PREFLIGHT), `the preflight answered ${kv.PREFLIGHT}, which this skill has no branch for`);
    return halted(c, show(kv), A.noteLines(s));
  }
  const git = F.exec("git", ["rev-parse", "--show-toplevel"]);
  need(git.code === 0 && git.out.trim(), "the current directory is not in a git checkout");
  c.save({ phase: "web" });
  return c.answer("run", [line("PR_URL", kv.PR_URL), A.noteLines(s), A.logSteps(s.cats),
    step("Run the next line with run_in_background: true."),
    run(tool(WAIT, { "--session": c.sid, "--repo": git.out.trim() })),
    A.WEB_MERGE_STEPS, step("End the turn with that reply, the PR URL first."),
    c.then("web-merge", "--result <its WEB_MERGE= value>", "On the completion notice run")]);
}

function webMerged(c) {
  phaseIs(c, ["web"], "no web-merge wait was started");
  if (c.result === "merged") return merged(c);
  return stop(WEB_MERGE_STOPS[c.result]);
}

F.runDriver({
  name: "get-release-approval",
  file: "skills/get-release-approval/scripts/get-release-approval-driver.js",
  points: {
    start: { run: start },
    pm: { results: ["ok", "conventional", "not-ok"], run: pm },
    gate: { results: ["yes", "no"], run: gate },
    tl4: { results: ["answered"], run: tl4 },
    present: { results: ["presented"], input: "text?", run: presented },
    reproduction: { results: ["script", "waive"], input: "text?", run: reproduction },
    waive: { results: ["approve", "deny"], input: "text?", run: waive },
    "web-merge": { results: ["merged", ...Object.keys(WEB_MERGE_STOPS)], run: webMerged },
  },
}, process.argv.slice(2));

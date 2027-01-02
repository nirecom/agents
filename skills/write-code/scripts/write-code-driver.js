#!/usr/bin/env node
"use strict";
// /write-code as directives (#3331). Every call takes --session <sid>.
//   --at start | plan | approve --result approved|revise | model --result <alias>
//   --at edited --result failed | edited --input <JSON {files, what, why, skipped, scope}>
//   --at gate [--result approved|revise]
// It writes only its own state; the self-checks, the handoff records and the sentinels it only prints.

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");
const P = require("../../../bin/lib/skill-driver/planning");
const { constraintLines } = require("../../../bin/lib/skill-driver/write-constraints");
const { ALLOWED_MODEL_ALIASES } = require("../../../hooks/lib/role-model");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");

const { step, run, cont, line, tool, relay, need, stop, blocked, isObject, isText, oneLine } = F;
const STEP_NAME = "write_code";
const FACTS = "bin/workflow/read-session-facts";
const NEXT_STEP = "bin/workflow/next-step";
const IN_PROGRESS = 'echo "<<WORKFLOW_MARK_STEP_write_code_in_progress>>"';
const COMPLETE = 'echo "<<WORKFLOW_MARK_STEP_write_code_complete>>"';
const SUMMARY_CHARS = 280;
const TO_EDITED = '--input <scratchpad file with JSON {"files": [every edited path], "what": "<what changed>", "why": "<why>", "skipped": [each `check skipped` note], "scope": [each scope-expansion note]}>';

function facts(c) {
  const r = c.cli(FACTS, ["--session", c.sid]);
  if (r.code !== 0) stop(`${F.whyOf(FACTS, r)}; report it via /supervisor-report`);
  const kv = F.parseKv(r.out);
  if (!kv.PLANS_DIR || kv.PLANS_DIR === "NONE") stop("PLANS_DIR=NONE: there is no plans directory; report it via /supervisor-report");
  return kv;
}

const listPath = (kv, sid) => `${kv.PLANS_DIR.replace(/\\/g, "/")}/${sid}-write-code-files.txt`;

function toList(c, file) {
  return [
    step("List the planned edits, one line per file: path and change intent."),
    step(`Write every file you plan to edit to ${file} with the Write tool: one repo-relative path per line, nothing else.`),
    step("Keep that list complete: signals S1b and S4 read nothing else."),
    c.then("plan"),
  ];
}

function start(c) {
  const kv = facts(c);
  const again = kv.REENTRY_REMAINING_write_code === "1";
  c.save({ phase: "plan" });
  return c.answer("judge", [line("PLANS_DIR", kv.PLANS_DIR), again && line("REENTRY_REMAINING_write_code", "1"),
    step("Read the rules and target files that skills/write-code/SKILL.md names for planning the edits."),
    again && step("This is a re-run: first sweep the code for every defect of its kind."),
    toList(c, listPath(kv, c.sid))]);
}

function judgeLevel(c, s) {
  c.save({ ...s, phase: "model" });
  return c.answer("judge", [line("JUDGE_POINT", "complexity-judge"), line("JUDGE_STAGE", "write-code"),
    step("Follow skills/_shared/jev-two-stage-judge.md with point=complexity-judge stage=write-code, even when an evaluation is stored; never judge the level inline."),
    step('Show as text, not by echo: > Model selected: **<its model= alias>** (signals: <its SIGNALS_CSV, or "none">)'),
    c.then("model", "--result <its model= alias>")]);
}

function plan(c) {
  const s = c.load();
  const kv = facts(c);
  const file = listPath(kv, c.sid);
  let text = "";
  try {
    text = fs.readFileSync(toWindowsPath(file), "utf8");
  } catch (e) {
    blocked(`the file list cannot be read (${e.code || e.message}): write ${file}, then run --at plan again`);
  }
  const files = F.linesOf(text).map((l) => l.trim()).filter(Boolean);
  need(files.length > 0, `the file list is empty: write ${file}, then run --at plan again`);
  if (kv.GATE_CONFIRM_CODE === "OFF") return judgeLevel(c, s);
  c.save({ ...s, phase: "approve", list: file });
  return c.ask("write-code.edit-plan-approve", {
    question: `Edit these ${files.length} file(s) as planned? ${files.join(", ")}`,
    options: ["Approve the edits", "Revise the plan of the edits"],
  }, [step("Show the planned edits, one line per file: path and change intent."), c.then("approve", "--result approved|revise", "Pass the answer")]);
}

function approve(c) {
  const s = P.load(c, ["approve"], "nobody was asked about the edits; run --at plan first");
  if (c.result === "approved") return judgeLevel(c, s);
  return c.answer("judge", [step("Change the planned edits as the user says."), toList(c, s.list)]);
}

function launch(c, s, before) {
  return c.answer("launch-code-writer", [line("MODEL", s.model), before, constraintLines(),
    step('Launch code-writer (Agent tool, subagent_type "code-writer", mode "default") with `model:` = MODEL, never the level high / low.'),
    step("Its prompt carries the target files and planned edits, and the canonical line of the rules/shell-commands.md Subagent Dispatch Prompts section."),
    step("It may also carry the PROJECT NFR block of skills/_shared/nfr-severity-calibration.md as an implementation constraint."),
    c.then("edited", "--result failed", "When it failed, show its tool output and run"),
    c.then("edited", TO_EDITED, "Otherwise run")]);
}

function model(c) {
  const s = P.load(c, ["model", "writer"], "no model is awaited; run --at plan first");
  const next = { ...s, phase: "writer", model: c.result };
  c.save(next);
  return launch(c, next, run(IN_PROGRESS));
}

function parseReport(text) {
  let v = null;
  try {
    v = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    blocked(`the report is not JSON: ${e.message}`);
  }
  need(isObject(v), "the report must be a JSON object");
  const single = (t) => isText(t) && !/[\r\n\u2028\u2029]/.test(t);
  const { files, what, why, skipped = [], scope = [] } = v;
  need(Array.isArray(files) && files.length > 0 && files.every(single), "files must be a list of at least one path, each on one line");
  need(single(what) && single(why), "what and why must each be a text on one line");
  need([skipped, scope].every((l) => Array.isArray(l) && l.every(single)), "skipped and scope must be lists of one-line texts");
  return { files, what, why, skipped, scope };
}

function edited(c) {
  const s = P.load(c, ["writer", "edited"], "no writer was started; begin again at --at start");
  need((c.result === undefined) !== (c.input === undefined), "pass either --result failed or --input with the report");
  if (c.result === "failed") return launch(c, s, step("Fix what the shown tool output names: add it to the planned edits."));
  const report = parseReport(c.input);
  c.save({ ...s, phase: "edited", report });
  return c.answer("run", [
    run(tool("skills/write-code/scripts/self-check-siblings.sh", report.what, report.why)),
    run(tool("skills/write-code/scripts/detect-contract-pins.sh", ...report.files)),
    step("Treat the siblings left out; when that edits more files, run --at edited again with the whole report."),
    step("Keep the files detect-contract-pins.sh flags for the review."),
    c.then("gate"),
  ]);
}

const complete = (c, shown = []) => c.answer("run", [shown, run(COMPLETE), run(tool(NEXT_STEP, "--session", c.sid)),
  step("Follow the ACTION that next-step prints.")]);

const NOTES = [
  ["skipped", "CHECK_SKIPPED", "E", "write-code:checks-skipped", () => "-"],
  ["scope", "SCOPE_EXPANSION", "D", "write-code:scope-expansion", (c) => P.planPath(c.sid, "DETAIL_MD")],
];

function present(c, { files, ...report }, shown) {
  const noted = NOTES.filter(([k]) => report[k].length > 0);
  return c.answer("present", [shown, files.map((f) => line("FILE", f)),
    noted.map(([k, label]) => report[k].map((n) => line(label, n))),
    noted.map(([k, , cls, key, pointer]) => cont(tool("bin/workflow/handoff-append", { "--class": cls, "--step": STEP_NAME, "--key": key,
      "--summary": oneLine(report[k].join("; ")).slice(0, SUMMARY_CHARS), "--pointer": pointer(c), "--origin": "procedure-point" }))),
    step("Show the user the final edited files, the notes above and the files detect-contract-pins.sh flagged, without a diff, and wait for the answer."),
    c.then("gate", "--result approved|revise", "Pass the answer")], { hint: P.UNTRUSTED });
}

function gate(c) {
  const s = P.load(c, ["edited"], "no report of the writer is stored; run --at edited first");
  if (c.result === "approved") return complete(c);
  if (c.result === "revise") return launch(c, s, step("Add to the planned edits what the user wants changed."));

  const r = c.cli(NEXT_STEP, ["--gate", "--session", c.sid]);
  need(r.code === 0, F.whyOf(`${NEXT_STEP} --gate`, r));
  const g = P.gateAnswer(r.out, STEP_NAME);
  const shown = relay(r.out);
  const halt = (action, why) => c.answer(action, shown, { reason: why, hint: `${why}. ${F.HALT_HINT}` });
  if (g.foreign) return halt("stop", `the gate is about another step than ${STEP_NAME}`);
  if (g.action === "proceed") return complete(c, shown);
  if (g.action === "ask") return present(c, s.report, shown);
  if (g.action === "audit-wait" || g.action === "audit-block") {
    return c.answer(g.action, [shown, step("Follow GATE_HINT; never complete the step before the gate allows it."), c.then("gate", "", "Then ask the gate again")], { hint: P.UNTRUSTED });
  }
  if (g.action === "none") return halt("stop", "no gate is open for this step");
  return halt("blocked", `next-step --gate answered ${oneLine(g.action) || "nothing"}, which this step has no branch for`);
}

F.runDriver({
  name: "write-code",
  file: "skills/write-code/scripts/write-code-driver.js",
  points: {
    start: { run: start },
    plan: { run: plan },
    approve: { results: ["approved", "revise"], run: approve },
    model: { results: ALLOWED_MODEL_ALIASES, run: model },
    edited: { results: ["failed"], optional: true, input: "text?", run: edited },
    gate: { results: ["approved", "revise"], optional: true, run: gate },
  },
}, process.argv.slice(2));

#!/usr/bin/env node
"use strict";
// /workflow-init around bin/workflow/workflow-init-driver, whose stdout and checkpoint are its input (#3331).
//   --at migrate --result ok|skipped|failed --session <sid>
//   --at init --input <file with the stdout of that driver> --session <sid>
//   --at validity --session <sid>
// Every line of that driver but ACTION, ASK_ID and NEXT_HINT is relayed as printed.

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");
const { readCheckpoint } = require("../../../bin/workflow/lib/workflow-init/checkpoint");
const { sanitizeInline, quoteBlock } = require("../../../hooks/lib/untrusted-text-sanitize");

const { step, run, cont, tool, q, raw, linesOf, parseKv, oneLine, sentinel, isObject, stop, blocked, need } = F;
const INNER = "bin/workflow/workflow-init-driver";
const MARK = 'echo "<<WORKFLOW_MARK_STEP_workflow_init_complete>>"';
const NOTIFY = step("Send the recorded PM notifications per skills/_shared/pm-notify.md.");

const unquote = (v) => String(v || "").replace(/^(['"])(.*)\1$/, "$2");
const saveOutput = (c, before) => c.then("init", "--input <that file>", `${before}, write its stdout unchanged to a scratchpad file with the Write tool and run`);

function migrate(c) {
  if (c.result === "failed") stop("the repo migration failed; show the /migrate output");
  return c.answer("run", [
    step(`Run: node "$AGENTS_MAIN_ROOT/${INNER}" <the issue words the user passed, like #15, 15 or repo#15, each in single quotes; never the whole prompt>`),
    saveOutput(c, "Whatever its exit code"),
  ]);
}

function checkpointOf(file) {
  let r;
  try {
    r = readCheckpoint(file);
  } catch (e) {
    r = { error: "malformed", message: e.message };
  }
  need(r.ok && isObject(r.data) && isObject(r.data.state), `the checkpoint ${file} cannot be used: ${r.error || "malformed"} ${r.message || ""}`);
  return r.data.state;
}

const titleOf = (state, n) => {
  const issue = (state.issue_json_cache || {})[n];
  return (issue && F.isText(issue.title) && sanitizeInline(issue.title).trim()) || "(title unavailable)";
};

function intentLines(c, state) {
  const r = c.cli("bin/plan-artifact-path", ["--step", "clarify_intent", "--session", c.sid]);
  const file = r.out.trim();
  if (r.code !== 0 || !file) stop(`the intent path cannot be resolved: ${oneLine(r.err || "no path")}`);
  return [
    step(`Write ${file} from the lines down to the next STEP, as they are; fill Title, Background / Motivation and Scope / Constraints from the context file, without any workflow sentinel.`),
    [`# Agreed Requirements — ${c.sid}`, "**Title:** <one-line title>", "", "## Issues",
      ...state.issues.map((n) => `- #${n}: ${titleOf(state, n)}`), "", "## Glossary", "", "## Background / Motivation", "",
      "## Scope / Constraints", "", "## Accepted Tradeoffs (intent)", "なし", ""].map(raw), // lang-check: ignore — the empty-section word of intent.md (functional data)
  ];
}

function prefillLines(c, state) {
  const n = state.issues[0];
  const issue = (state.issue_json_cache || {})[n] || {};
  return [
    step(`Write ${c.plansDir}/${c.sid}-issue-prefill.md from the lines down to the next STEP, as they are, then one blank line and the stdout of render-issue-comments. When that command failed, leave its section out, put nothing in its place, and keep its stderr out of every file.`),
    raw(`<!-- Issue #${n} seed for clarify-intent. Confirm framing, do not start from scratch. -->`), raw(""),
    raw(`# Issue #${n}: ${titleOf(state, n)}`), raw(""),
    quoteBlock(issue.body || "").split("\n").map(raw),
  ];
}

function surveyLines(c) {
  const dir = `${c.plansDir}/${c.sid}`;
  const prompt = (kind) => step(`survey-${kind} prompt: session-id=${c.sid} context_path=${dir}-context.md artifact_path=${dir}-survey-${kind}.md — read context_path, follow the Procedure of skills/survey-${kind}/SKILL.md, write to artifact_path, never invoke make-outline-plan.`);
  return [
    step("Launch the survey-code and survey-history subagents per skills/_shared/subagent-concurrency.md SC-P with the two prompts below, each with the canonical line of rules/shell-commands.md Subagent Dispatch Prompts. Emit no NEXT_STEP_PAUSE."),
    prompt("code"), prompt("history"),
  ];
}

const ROUTES = ["META", "A", "B", "C"];
function launch(c, kv, relayed) {
  need(F.isText(kv.CHECKPOINT), `${INNER} printed no CHECKPOINT`);
  need(ROUTES.includes(kv.PATH_DECISION), `unknown PATH_DECISION: ${kv.PATH_DECISION || "none"}`);
  const state = checkpointOf(kv.CHECKPOINT);
  const route = kv.PATH_DECISION;
  need(Array.isArray(state.issues) && state.issues.every((n) => /^\d+$/.test(String(n))) && (route === "C" || state.issues.length > 0),
    "the checkpoint holds no usable issue list");
  const material = route === "A" ? intentLines(c, state) : route === "B" ? prefillLines(c, state) : [];
  const surveys = surveyLines(c);
  c.save({ route, issues: state.issues, repoMap: state.repo_map || {} });
  return c.answer("launch-surveys", [
    relayed, NOTIFY,
    cont(tool("bin/pm-instructions", "--timing", "session-start", "--checkpoint", kv.CHECKPOINT)),
    route === "B" && cont(tool("bin/workflow/render-issue-comments", "--checkpoint", kv.CHECKPOINT, "--issue", state.issues[0])),
    step("Follow a non-empty stdout of pm-instructions for this session; when it failed, show its stderr line to the user and go on."),
    material, surveys, c.then("validity", "", "When both subagents ended, whatever their results, run"),
  ]);
}

const HANDLERS = {
  ask_user(c, kv, lines) {
    need(kv.ASK_ID && kv.QUESTION && kv.OPTIONS_DISPLAY && kv.CHECKPOINT, `${INNER} printed an incomplete ask_user`);
    return c.ask(`workflow-init.${kv.ASK_ID.replace(/_\d+$/, "")}`, { question: kv.QUESTION, options: kv.OPTIONS_DISPLAY, encoded: true }, [
      lines.filter((l) => !/^(?:QUESTION|OPTIONS_DISPLAY)=/.test(l)).map(raw),
      run(`node "$AGENTS_MAIN_ROOT/${INNER}" --resume ${q(kv.CHECKPOINT)} --answer '<token>'`),
      saveOutput(c, "After the RUN line"),
    ], "Put the chosen option token in place of <token>.");
  },
  blocked: (c, kv, lines) => c.answer("blocked", [kv.REASON === "multi-pm" && NOTIFY, lines.map(raw)],
    { hint: `${unquote(kv.NEXT_HINT)} Show the reason to the user and stop.`, reason: "see the lines below" }),
  invoke(c, kv, lines) {
    need(F.isText(kv.NEXT_SKILL), `${INNER} printed no NEXT_SKILL`);
    return c.answer("invoke", lines.map(raw), { hint: `${unquote(kv.NEXT_HINT)} Run NEXT_SKILL with the Skill tool.` });
  },
  emit_sentinel(c, kv, lines) {
    need(/^<<WORKFLOW_[A-Za-z_]+(?:: [^>"$`\\]*)?>>$/.test(kv.SENTINEL || ""), `${INNER} printed no usable SENTINEL`);
    return c.answer("run", [lines.map(raw), run(`echo "${kv.SENTINEL}"`)], { hint: unquote(kv.NEXT_HINT) });
  },
  done: (c, kv, lines) => launch(c, kv, lines.map(raw)),
};

function init(c) {
  const kv = parseKv(c.input);
  need(Object.prototype.hasOwnProperty.call(HANDLERS, kv.ACTION || ""), `the input holds no ACTION of ${INNER} to follow: ${kv.ACTION || "none"}`);
  return HANDLERS[kv.ACTION](c, kv, linesOf(c.input).filter((l) => !/^(?:ACTION|ASK_ID|NEXT_HINT)=/.test(l)));
}

function surveyValid(c, kind) {
  try {
    return fs.readFileSync(`${c.plansDir}/${c.sid}-survey-${kind}.md`, "utf8").includes("## Verified Claims");
  } catch {
    return false;
  }
}

const COMPLETE = ["--advance", "--step", "workflow_init", "--complete"];
const TAIL = {
  META: (c, s) => ["run", [
    run(tool("bin/workflow/set-deliverable-type", "--session", c.sid, "--type", "wf-meta", ...COMPLETE)),
    run(sentinel("WORKFLOW_CLARIFY_INTENT_NOT_NEEDED", "meta issue — WF-META type; intent confirmed from issue body")),
    s.issues.map((n) => step(`Create every planned sub-issue of #${n} in one bulk pass: /issue-create --skip-survey with --verdict bulk-sub-of --parent ${n} --manifest <file>.`)),
    NOTIFY, step("Invoke make-outline-plan with the Skill tool."),
  ]],
  A: (c, s) => ["judge", [
    run(`env SESSION_ID=${q(c.sid)} ${tool("skills/workflow-init/scripts/path-a-label-and-board.sh",
      ...Object.entries(s.repoMap).flatMap(([i, repo]) => ["--repo-map", `${i}:${repo}`]), ...s.issues)}`),
    run(tool("bin/workflow/next-step", ...COMPLETE)),
    run(sentinel("WORKFLOW_CLARIFY_INTENT_NOT_NEEDED", `issue #${s.issues[0]} has intent:clarified label`)),
    step("Follow skills/_shared/complexity-and-outline-skip.md end to end, then invoke make-outline-plan with the Skill tool."),
  ]],
  B: (c, s) => ["invoke", [run(MARK), step(`Invoke clarify-intent with #${s.issues[0]} in its args.`)], "clarify-intent"],
  C: () => ["invoke", [run(MARK), step("Invoke clarify-intent without an issue number.")], "clarify-intent"],
};

function validity(c) {
  const s = c.load();
  if (!ROUTES.includes(s.route) || !Array.isArray(s.issues) || !isObject(s.repoMap)) blocked("the state of workflow-init is broken; run --at init again");
  const failed = ["code", "history"].filter((kind) => !surveyValid(c, kind)).map((kind) => run(sentinel("WORKFLOW_SURVEY_AGENT_FAILED", `survey-${kind}`)));
  const [action, body, skill] = TAIL[s.route](c, s);
  return c.answer(action, [failed, body], { skill, hint: "A command that prints no ACTION= line needs no answer; go on to the next line." });
}

F.runDriver({
  name: "workflow-init",
  file: "skills/workflow-init/scripts/workflow-init-driver.js",
  points: {
    migrate: { results: ["ok", "skipped", "failed"], run: migrate },
    init: { input: "text", run: init },
    validity: { run: validity },
  },
}, process.argv.slice(2));

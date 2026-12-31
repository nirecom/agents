"use strict";
// The supervisor subagent's alert mode review (#3331): start -> codex -> [findings] -> finalize -> verified -> end;
// resume lifts the block after the user acknowledged an error.
const { step, run, line, tool, need, stop, whyOf, isObject, isText, oneLine, q } = require("./lib/core");

const WRITE = "bin/supervisor-write-alert";
const CHECKLIST = [
  "Group Layer 1 findings that share a `co_blocked_by` value, and those whose `timestamp`s fall within 60 seconds of each other; treat each group as one item, attributed to the single upstream operation that triggered it.",
  "Intent alignment: does the work serve the stated intent?",
  "Scope drift: has it expanded past the agreed scope?",
  "Non-goal violation: has it touched declared non-goals?",
  "Tacit knowledge continuity: does new code match surrounding patterns and unwritten conventions?",
  "Perspective: does the change satisfy CPR-E2C, CPR-ORTH and CPR-E2E? For cascade failures, file one finding on the most-upstream root cause; downstream findings reference it.",
  "WORKTREE_OFF / WORKFLOW_OFF proposal validity, on an off-proposal trigger only: read skills/_shared/off-legitimacy-rubric.md and classify the reason by it. Never classify `git -c workflow.wip=1` (`--wip`) as an improvised bypass. Sanctioned-command false-block (skills/enforce-workflow-off/SKILL.md): recommend filing a fix issue for the enforce-worktree regression. Improvised bypass: recommend reverting and using the proper escape hatch.",
  "/issue-create Phase 4 dispatch: on `issue-create-dispatch.sh ... --final-artifact <path>`, the transcript before it must contain `gh issue list --state all --search \"<keyword tokens>\"`, at least one more `gh issue list` search on symptom tokens, and `gh issue view <N> --json`; any absent is a possible Phase 1-3 bypass.",
  "Scope drift before merge: when a merge is blocked with `freshness-backstop:pre-merge`, or is approved but scope drift is a concern, read `scope_drift` in the audit-ledger entry of the referenced terminal run; never recompute it.",
];
const ACK = "Reply with a one-line ack only, starting with `[EM Supervisor]`, in the CONV_LANG language (default language when absent). State only that the review is recorded and the Stop hook surfaces the summary; never add finding details, first-aid guidance, or /issue-create recommendations, and never propose or invoke /workflow-init.";

// hooks/bash-guard misreads '\'' followed by ; or | as an operator outside the quotes, so an apostrophe is written '"'"' here.
const quoteDetail = (v) => (/'/.test(v) ? `'${oneLine(v).replace(/'/g, "'\"'\"'")}'` : q(v));
const finding = (sid, categories, severity, detail) => run([tool(WRITE, { "--finding-categories": categories, "--finding-severity": severity }),
  "--finding-detail", quoteDetail(detail), "--finding-reporter supervisor --session-id", q(sid)].join(" "));
const stateFile = (state) => step(`The state file is at the path this prints; its Layer 1 findings are advisory, not verdicts: ${tool("bin/workflow-control-dir", { "--session": state.effective, "--file": "supervisor-state.json" })}`);

function review(c, state, sources, before = []) {
  return c.go("findings", [...before, line("TRANSCRIPT", state.transcript), ...sources.map(step), stateFile(state), ...CHECKLIST.map(step)],
    "Work the JD Checklist yourself; assess intent and trajectory alignment, and never re-adjudicate technical correctness.");
}
const fromTranscript = "Read TRANSCRIPT and run the JD Checklist against it only; skip the plan artifacts.";

const isFinding = (f) => isObject(f) && isText(f.severity) && isText(f.detail)
  && (isText(f.categories) || (Array.isArray(f.categories) && f.categories.length > 0 && f.categories.every(isText)));
const FINALIZE = "Compute the verdict from confirmed findings only; null when there is none.";

// The supervisor agent has no Write tool, so it passes every input as an argument.
module.exports = { inlineInput: true, points: {
  start: {
    input: "json", inputNote: "JSON {wsid, effective, transcript} of the block reason; effective is the Session ID when its line is absent",
    run(c) {
      const i = c.input;
      need(isObject(i) && isText(i.wsid) && isText(i.effective) && isText(i.transcript), "the input needs wsid, effective and transcript");
      const state = { wsid: i.wsid, effective: i.effective, transcript: i.transcript };
      c.save(state);
      if (state.wsid === "UNAVAILABLE") {
        return review(c, state, [fromTranscript], [finding(state.effective, "env", "warning", "Workflow session ID: UNAVAILABLE; reviewed from the transcript only")]);
      }
      need(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(state.wsid), "wsid is not a session id");
      const plans = c.plansDir;
      const intent = `${plans}/${state.wsid}-intent.md`;
      const rel = "bin/supervisor-check-session-active";
      const active = c.cli(rel, [{ "--wsid": state.wsid, "--plans-dir": plans }]);
      if (active.code === 1) return review(c, state, [`Read ${intent}; the session is terminated, so skip its outline and detail.`, fromTranscript]);
      if (active.code !== 0) stop(whyOf(rel, active));
      return c.go("codex", [
        line("INTENT", intent), line("OUTLINE", `${plans}/${state.wsid}-outline.md`), line("DETAIL", `${plans}/${state.wsid}-detail.md`),
        step("Read INTENT, OUTLINE and DETAIL."), stateFile(state),
        run(tool("bin/supervisor-findings-codex", { "--mode": "alert", "--sid": state.effective, "--wsid": state.wsid, "--transcript": state.transcript, "--artifact": intent })),
      ]);
    },
  },
  codex: {
    input: "text", inputNote: "stdout of supervisor-findings-codex",
    run(c) {
      const state = c.load();
      const lines = c.input.split(/\r?\n/);
      const out = lines.map((l) => /^OUTFILE:\s*(\S.*)$/.exec(l)).find(Boolean);
      if (/^STATUS:\s*SUCCESS\s*$/.test(lines[0]) && out) {
        return c.go("finalize", [run(tool(WRITE, { "--ingest-generated-jsonl": out[1].trim(), "--session-id": state.effective }))], `Add no findings of your own. ${FINALIZE}`);
      }
      return review(c, state, ["Read TRANSCRIPT besides the plans already read."]);
    },
  },
  findings: {
    input: "json", inputNote: "JSON array of {categories: <csv>, severity, detail}, one per confirmed finding, [] for none",
    run(c) {
      const state = c.load();
      need(Array.isArray(c.input) && c.input.every(isFinding), "the input must be an array of {categories, severity, detail}");
      return c.go("finalize", c.input.map((f) => finding(state.effective, [].concat(f.categories).join(","), f.severity, f.detail)), FINALIZE);
    },
  },
  finalize: {
    results: ["notice", "warning", "error", "null"],
    run(c) {
      const { effective } = c.load();
      return c.go("verified", [
        run(tool(WRITE, { "--last-run-at": new Date().toISOString(), "--cumulative-severity": c.result, "--clear-alert-armed-at": true, "--set-alert-phase": "done", "--session-id": effective })),
        run(tool("bin/supervisor-finalize-verify", { "--session-id": effective })),
      ]);
    },
  },
  verified: {
    results: ["0", "1"], resultNote: "exit code of supervisor-finalize-verify: 0|1",
    run: (c) => (c.result === "0" ? c.done([step(ACK)]) : c.halt("stop", "supervisor-finalize-verify failed; the report is already filed, so abort")),
  },
  resume: {
    input: "json", inputNote: "JSON {\"effective\": the effective state session id}",
    run(c) {
      need(isObject(c.input) && isText(c.input.effective), "the input needs effective");
      return c.done([run(tool(WRITE, { "--set-alert-phase": "paused", "--session-id": c.input.effective }))]);
    },
  },
} };

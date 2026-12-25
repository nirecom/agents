"use strict";
// Codex review loop exit -> orchestrator action (#3275): the Quick reference and "Escalation by format"
// tables as data (the docs carry print-codex-review-loop-actions output), the RAW_FILE names, and the
// per-stage directive block codex-review-loop-next-action prints. Hints hold no "'" (single-quoted).

const fs = require("fs");
const path = require("path");
const { formatContract, formatRunLine } = require("../workflow/lib/directive-output");
const { acceptSentinelHint } = require("../../hooks/workflow-state/reentry/accept-gate");

const QUICK_HEADER = ["Exit", "Name", "Orchestrator action"];
const QUICK_ROWS = [
  ["0", "APPROVED", "Write/confirm phase."],
  ["1", "CONTINUE", "Capture RAW → append round log → re-invoke planner with `model: PLANNER_MODEL`."],
  ["2", "ESCALATE", "Present concern summary → stop loop; per-format follow-up: exit-codes.md \"Escalation by format\"."],
  ["3", "codex CLI unusable", "Run the four fallback steps of \"Exit 3 = \" above; the fallback round's exit code is handled by this table."],
  ["4", "HALT", "Surface stderr verbatim; do not fall back."],
  ["6", "HIGH_UNRESOLVED", "Present HIGH concern summary → stop loop; do not proceed to write/confirm."],
  ["7", "FINALIZE_FAILED", "HALT; surface `## Concern Ledger: FINALIZE-FAILED` line; do not emit sentinel."],
  ["8", "re-invoked after terminal (every stage wrapper)", "HALT; unchanged since last terminal exit — AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`) per \"Escalation by format\"."],
  ["9", "exit 6 termination, content changed but residual HIGH neither closed in the ledger nor accepted (every stage wrapper)", "HALT; accept via `node \"$AGENTS_MAIN_ROOT/bin/accept-exit6-residual\"` (or `WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED` for review-tests) then re-run."],
  ["11", "BASELINE_FAILED", "HALT; no fallback. Stderr names the case: the recorded review version cannot be read → discard it with a downstream reset (re-run `/workflow-init`); it could not be written or the ref moved under the update → remove the cause and re-run; no sent record → follow stderr."],
  ["12", "OVER_LIMIT", "Nothing sent, no round used; the input is recorded as Dropped. Narrow the input and re-run, or accept the Dropped input through the step's accept exit (`docs/architecture/claude-code/accept-sentinel-gate.md`)."],
];

const ESC_HEADER = ["exit", "`outline-plan`", "`detail-plan`", "`security-plan` / `security-code` / `test-review`"];
const ESC_ROWS = [
  ["2 ESCALATE", "Present the concern summary, stop the loop, confirm direction via AskUserQuestion (`metadata.source=codex-review-loop.escalate`), then re-clarify with `/clarify-intent` (MOP-6). No accept CLI.", "Present the `review-loop-summarize-concerns` summary, stop the loop, wait for the user's decision. No accept CLI.", "Only a round-cap refusal (no risk signal here): follow the NEXT_HINT."],
  ["6 HIGH_UNRESOLVED", "Present the summary, stop, ask with the last column's dialog: return to `/clarify-intent` / accept residual HIGH / abort. Accept as in the last column.", "Present the summary, stop, ask with the last column's dialog: fix the plan and re-run / accept residual HIGH / abort. Accept as in the last column.", "Present the summary, stop, AskUserQuestion (`metadata.source=codex-review-loop.high-unresolved-accept`): fix and re-run / accept residual HIGH / abort. Accept → `node \"$AGENTS_MAIN_ROOT/bin/accept-exit6-residual\" --session <session-id> --format <outline-plan\\|detail-plan\\|security-plan\\|security-code\\|test-review> --reason \"<text>\"` (review-tests may use its sentinel instead)."],
  ["8 unchanged re-run after terminal", "AskUserQuestion (`metadata.source=codex-review-loop.unchanged-rerun`): fix the content / abort.", "Same.", "Same (review-tests may emit its sentinel instead)."],
  ["9 re-run after exit 6 without accept", "Return to the exit 6 accept step. A HIGH since closed in the ledger needs no accept (the wrapper releases the guard); an accept applies only to that exit 6 terminal and lapses when a new terminal is armed.", "Same.", "Same."],
  ["4 infrastructure failure (incl. control-dir migration failure)", "HALT; surface stderr verbatim.", "Same.", "Same."],
];

function renderTable(header, rows) {
  const row = (cells) => "| " + cells.join(" | ") + " |\n";
  return row(header) + "|" + "---|".repeat(header.length) + "\n" + rows.map(row).join("");
}
const quickReferenceTable = () => renderTable(QUICK_HEADER, QUICK_ROWS);
const escalationTable = () => renderTable(ESC_HEADER, ESC_ROWS);

// d.1 RAW_FILE basename per FORMAT.
const RAW_PREFIX = {
  "detail-plan": "", "outline-plan": "outline-", "security-plan": "security-plan-",
  "test-review": "test-review-", "security-code": "security-code-",
};
function rawFileName(format, sessionId, round) {
  if (!Object.prototype.hasOwnProperty.call(RAW_PREFIX, format)) throw new Error(`rawFileName: unknown format ${format}`);
  return `${sessionId}-${RAW_PREFIX[format]}codex-round-${round}-raw.md`;
}

const ROOT = '"$AGENTS_MAIN_ROOT';
const MODEL = `model: = the model= line of node ${ROOT}/bin/resolve-role-model" --role reviewer`;
const DISPATCH = "its prompt carries the canonical line of the rules/shell-commands.md Subagent Dispatch Prompts section";
const ACCEPT = (fmt) => `${ROOT}/bin/accept-exit6-residual" --session <session-id> --format ${fmt} --reason "<text>"`;
const ACCEPT_ASK = (fmt, fix) => `AskUserQuestion (metadata.source=codex-review-loop.high-unresolved-accept): ${fix} / accept residual HIGH / abort; accept → node ${ACCEPT(fmt)}`;
const UNCHANGED = "AskUserQuestion (metadata.source=codex-review-loop.unchanged-rerun): fix the content / abort";
const wrapperRun = (stage, flag) => formatRunLine(`bash ${ROOT}/skills/${stage}/scripts/run-codex-review-loop.sh" ${flag}`).trimEnd();

const OUTLINE_ESCALATE = "confirm direction via AskUserQuestion (metadata.source=codex-review-loop.escalate), then re-run /clarify-intent (adjust path: scope needs revision)";
const ROUND_CAP = "the round cap is used up: no reviewer ran and nothing was recorded, so the results of the earlier rounds stand; do not re-run this skill for another round and never emit WORKFLOW_RESET_FROM_*. Then ";
const capTriage = (step, fmt) => `triage the concerns of the earlier rounds (the SUMMARY lines below or, when there are none, the saved RAW_FILE of those rounds: <PLANS_DIR>/${rawFileName(fmt, "<session-id>", "<N>")}) per ${step}, tell the user the rounds are used up, and wait for the decision of the user.`;
const BRIEF_EXIT = "exit 1 of the brief run (step 1) is a refusal, no round ran: HALT, surface its stderr, launch no reviewer, emit no sentinel; only its other non-zero exits go through this CLI";

// The review-residual exit (#3267) of exits 2 / 6 / 9: residual = {step, then}, the workflow step and what follows the accept.
const RESIDUAL_EXITS = [2, 6, 9];
const residualExit = (r) => `To leave the open concerns as they are instead, ${acceptSentinelHint("review-residual", r.step)}; once applied, ${r.then}.`;

// Stage facts: format, reviewer, label of the follow-up step, and the exit of a round-cap refusal (capExit).
const STAGES = {
  "make-outline-plan": { format: "outline-plan", reviewer: "outline-reviewer", planner: "outline-planner", step: "MOP-5", next: "MOP-7",
    capExit: `present this state and ${OUTLINE_ESCALATE}.`, residual: { step: "outline", then: "go to MOP-7 instead of /clarify-intent" } },
  "make-detail-plan": { format: "detail-plan", reviewer: "detail-reviewer", planner: "detail-planner", step: "MDP-5", next: "MDP-7",
    capExit: "present this state and wait for the decision of the user.", residual: { step: "detail", then: "proceed to MDP-7" } },
  "review-plan-security": { format: "security-plan", reviewer: "plan-security-reviewer", capExit: capTriage("RPS-3", "security-plan") },
  "review-tests": { format: "test-review", reviewer: "test-reviewer",
    capExit: `HALT with neither sentinel (no RUN-IN-MAIN line) and report this state with its exit (WARNINGS_ACCEPTED exit of ## Rules): ${acceptSentinelHint("review-tests-warnings", "review_tests")}.` },
  "review-code-security": { format: "security-code", reviewer: "security-scanner", capExit: capTriage("RCS-3", "security-code"),
    residual: { step: "review_security", then: "review_security is complete, so emit no completion sentinel" } },
};

function fallbackRaw(fmt) {
  const stage = { "outline-plan": "outline", "detail-plan": "detail" }[fmt] || fmt;
  return `<PLANS_DIR>/<session-id>-${stage}-fallback-raw.md`;
}

// rows(stage, s) -> { exit: [action, hint, runLines?, skill?] } for exits 0-3, 6 (shared HALT rows added below).
function stageRows(stage, s) {
  const fmt = s.format;
  const raw = `<PLANS_DIR>/${rawFileName(fmt, "<session-id>", "<N>")}`;
  const fallback3 = `silently launch ${s.reviewer} with ${MODEL}, by the four fallback steps of skills/_shared/codex-review-loop.md "Exit 3 = " (step 1 is the RUN line; raw ${fallbackRaw(fmt)}); ${DISPATCH}; handle the fallback round exit code by this CLI again; ${BRIEF_EXIT}`;
  if (s.planner) {
    const outline = fmt === "outline-plan";
    return {
      0: ["proceed", `APPROVED → ${s.next}.`],
      1: ["delegate", `re-delegate to ${s.planner} (Agent tool, model: PLANNER_MODEL = the model= of the stage) with the findings of ${raw} (saved by the wrapper), then loop back to ${s.step}` +
        (outline ? "; a round carrying a [upstream-inconsistency …] concern or a planner objection first runs skills/_shared/codex-review-loop/upstream-inconsistency-pause.md: its ask rows pause, its auto-a rows ride on the re-delegation." : ".")],
      2: ["stop", outline
        ? `present the concern summary below, stop the loop, ${OUTLINE_ESCALATE}. No accept CLI.`
        : "present the concern summary below, stop the loop, wait for the decision of the user (a blocking concern needs human attention). No accept CLI."],
      3: ["fallback", fallback3 + ".", [wrapperRun(stage, "--fallback-brief")]],
      6: ["stop", `present the HIGH concern summary below, stop the loop, do not proceed to ${s.next}; ${ACCEPT_ASK(fmt, outline ? "return to /clarify-intent" : "fix the plan and re-run")}.`],
    };
  }
  if (stage === "review-plan-security") {
    return {
      0: ["proceed", "→ RPS-5 (no RISK items)."],
      1: ["invoke", "present concerns via RPS-3; address them, then re-run /review-plan-security — the round counter survives, so the re-run counts as the next round.", null, stage],
      2: ["stop", "stop the loop → RPS-3 with the concern summary below."],
      3: ["fallback", `${fallback3}; its APPROVED verdict (fallback round exit 0) → RPS-5; its NEEDS_REVISION verdict → RPS-3.`, [wrapperRun(stage, "--fallback-brief")]],
      6: ["stop", `stop the loop → RPS-3 with the HIGH concern summary below; re-run only after ${ACCEPT_ASK(fmt, "fix and re-run")}.`],
    };
  }
  if (stage === "review-tests") {
    const brief = `${ROOT}/skills/review-tests/scripts/run-fallback-review.sh"`;
    return {
      0: ["proceed", "→ RT-5 COMPLETE (skip RT-4): end the final report with the RUN line as the RT-5b RUN-IN-MAIN line, FINGERPRINT from RT-5a; never run it in the fork. A REVIEW_LOOP_NOTE: downgraded-medium=<N> line is information only, never a WARNINGS ground.",
        [formatRunLine('echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=<FINGERPRINT>>>"').trimEnd()]],
      1: ["invoke", "present the gaps with suggested test cases → RT-5 WARNINGS (blocking); after the gaps are addressed and the tests re-staged, re-run /review-tests — the round counter survives, so the re-run counts as the next round.", null, stage],
      2: ["stop", "present the concern summary below → RT-5 WARNINGS; terminal: do not re-invoke write-tests or re-run /review-tests — the user accepts the gaps (WARNINGS_ACCEPTED exit of ## Rules) or they are addressed in a new session."],
      3: ["fallback", `CC fallback via test-reviewer (${MODEL}), four standalone Bash/Write steps under the same exports: 1. run the RUN line (bash ${brief} --brief); its stdout (FALLBACK_ROUND, the prior findings, the APPROVED_PLAN lines) is the brief. 2. silently launch test-reviewer in the foreground — never with run_in_background — and wait for its verdict, passing the brief verbatim; its dispatch prompt says: Read and follow rules/shell-commands.md before the first Bash command, and carries the canonical line of its Subagent Dispatch Prompts section and the BOUNDARY_VERSION: echo line of skills/_shared/codex-review-loop.md. 3. write its output via the Write tool to <PLANS_DIR>/<session-id>-test-review-fallback-raw.md. 4. run bash ${brief} <that file> and handle its exit code by this CLI again (an INPUT_ERROR <path> report → exit 4, HALT, no sentinel); ${BRIEF_EXIT}.`,
        [formatRunLine(`bash ${brief} --brief`).trimEnd()]],
      6: ["stop", `present the unresolved HIGH concerns below → RT-5 WARNINGS (never REVIEW_TESTS_COMPLETE); terminal as exit 2. To accept the residual HIGH: ${acceptSentinelHint("review-tests-warnings", "review_tests")}; or node ${ACCEPT(fmt)} (guard clear only).`],
    };
  }
  // review-code-security
  return {
    0: ["proceed", "APPROVED → Completion: the loop closed the open rows of the ledger, skip check-finalized; report no RISK items and emit the Completion sentinel."],
    1: ["invoke", "triage per RCS-3, report the findings, emit no sentinel; fix the code, then re-run /review-code-security — the round counter survives.", null, stage],
    2: ["stop", "present the concern summary below; triage per RCS-3; emit the Completion sentinel only on the all-rejected path."],
    3: ["fallback", `1. run the RUN line (FALLBACK_ROUND and, from round 2, the prior concerns). 2. render the carrier via bash ${ROOT}/bin/concern-ledger" render-concerns-log --plans-dir <PLANS_DIR> --session-id <session-id> --format review-security-shared and, if the returned path is non-empty and non-zero-size, export it as CTX_CONCERNS_LOG in the security-scanner environment so rejected concerns are not re-raised. 3. Launch the security-scanner subagent with ${MODEL} (JSON prompt keys: RCS-2), passing the brief. 4. save its reply verbatim with the Write tool to ${fallbackRaw(fmt)}. 5. re-run the wrapper with --prestaged-report <that path> --prestaged-producer security-scanner --prestaged-exec <COMPLETE|PARTIAL|ABSENT>, mapping the first-line status: of the reply complete→COMPLETE / partial→PARTIAL / failed→ABSENT; on failed still re-run with --prestaged-exec ABSENT so the round is recorded. Handle the step 5 exit code by this CLI again; ${BRIEF_EXIT}.`,
      [wrapperRun(stage, "--fallback-brief")]],
    6: ["stop", `HALT with the HIGH concern summary below; ${ACCEPT_ASK(fmt, "fix and re-run")} (terminate if rejected), then re-run.`],
  };
}

function haltRows(stage, s) {
  const fmt = s.format;
  const rt = stage === "review-tests";
  const rows = {
    4: ["blocked", `HALT; surface the wrapper stderr verbatim; do not launch ${s.reviewer}; emit no sentinel.`],
    7: ["blocked", `HALT; the ${fmt} unresolved-concerns artifact (skills/_shared/concern-ledger.md) could not be written; surface the ## Concern Ledger: FINALIZE-FAILED line; launch no fallback; emit no sentinel.`],
    8: ["blocked", rt
      ? "HALT (review scope unchanged); report the WARNINGS_ACCEPTED exit of ## Rules when exit-codes.md Accepted-warning recovery admits the evidence."
      : `HALT; unchanged since the last terminal exit — ${UNCHANGED}.`],
    9: ["blocked", rt
      ? "HALT; accept per exit-codes.md Escalation by format (the sentinel of ## Rules = write-code unblock + guard clear + in_progress terminal record restored to complete; bin/accept-exit6-residual = guard clear only), then re-run."
      : `HALT; return to the exit 6 accept step (${ACCEPT_ASK(fmt, "fix and re-run")}), then re-run; a HIGH since closed in the ledger needs no accept.`],
  };
  if (rt) rows[10] = ["blocked", "HALT without a sentinel; tell the user there is no change to review and report the WARNINGS_ACCEPTED exit of ## Rules."];
  rows[11] = ["blocked", `HALT; do not launch ${s.reviewer} or any fallback; emit no sentinel; surface the wrapper stderr verbatim. When it says the recorded review version cannot be read, discard the record with a downstream reset (re-run /workflow-init); when it says the version could not be written (or the ref moved under the update), remove the cause and re-run; when it says there is no record of the version sent, follow the steps it names.`];
  const acceptDropped = rt
    ? acceptSentinelHint("review-tests-warnings", "review_tests")
    : acceptSentinelHint("review-residual", (s.residual && s.residual.step) || "detail");
  rows[12] = ["blocked", `HALT; the review input is over the budget: nothing was sent, no round was used, and the input is recorded as Dropped; launch no fallback. Narrow the input and re-run, or leave the Dropped input unreviewed: ${acceptDropped}.`];
  return rows;
}

const NAMES = { 0: "APPROVED", 1: "CONTINUE", 2: "ESCALATE", 3: "CODEX_UNUSABLE", 4: "HALT", 6: "HIGH_UNRESOLVED", 7: "FINALIZE_FAILED", 8: "UNCHANGED_RERUN", 9: "EXIT6_NOT_ACCEPTED", 10: "EMPTY_SCOPE", 11: "BASELINE_FAILED", 12: "OVER_LIMIT" };

function readLines(file) {
  try { return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n"); } catch { return null; }
}
const noQuote = (text) => text.replace(/'/g, "’");

// nextAction({format, stage, exit, controlDir}) -> {rc, out}; rc 2 = unknown (stage, format, exit).
function nextAction({ format, stage, exit, controlDir }) {
  const s = Object.prototype.hasOwnProperty.call(STAGES, stage) ? STAGES[stage] : null;
  if (!s || s.format !== format) return { rc: 2, out: "" };
  const row = Object.assign(stageRows(stage, s), haltRows(stage, s))[exit];
  if (!row) return { rc: 2, out: "" };
  const skill = row[3];
  let [action, hint, runs] = row;
  const extra = [];
  let unfinalized = false;
  if (exit === 2 || exit === 6) {
    const check = controlDir ? readLines(path.join(controlDir, `${format}-finalize-check.txt`)) : null;
    if (check && check[0] === "failed") {
      unfinalized = true;
      action = "blocked";
      hint = "HALT; the concern ledger is not finalized (concern-ledger check-finalized failed); surface the FINALIZE_STDERR lines verbatim; emit no sentinel.";
      runs = null;
      extra.push(...check.slice(1).map((l) => "FINALIZE_STDERR: " + l));
    } else if (exit === 2 && check && check[0] === "round-cap") {
      hint = ROUND_CAP + s.capExit;
    }
    const summary = controlDir ? readLines(path.join(controlDir, `${format}-escalation-summary.txt`)) : null;
    if (summary) extra.push(...summary.map((l) => "SUMMARY: " + l));
  }
  if (s.residual && RESIDUAL_EXITS.includes(exit) && !unfinalized) hint = `${hint} ${residualExit(s.residual)}`;
  const out = formatContract({
    action, skill: skill || "", hint: noQuote(hint), reason: `codex-review-loop exit ${exit} (${NAMES[exit]}) of ${stage}`,
    extraLines: [...(runs || []), ...extra],
  });
  return { rc: 0, out };
}

module.exports = { quickReferenceTable, escalationTable, rawFileName, nextAction, RAW_PREFIX };

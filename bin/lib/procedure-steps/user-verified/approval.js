"use strict";
// What the user-verified procedure and the get-release-approval driver share (#3331): the preflight answer,
// the questions on the risk categories, and the texts around the `pr:` line and the sentinel.
const { step, run, line, sentinel, whyOf, parseKv, need, isObject, isText } = require("../lib/core");
const { nobodyAnswers } = require("../lib/interactive");

const PREFLIGHT = "skills/get-release-approval/scripts/preflight.sh";
const PR_LINK = "bin/pr-link";
const SINGLE = "user-verified.tl4-single";
const MULTI = "user-verified.tl4-multi";
const LOG = "WORKTREE_NOTES.md `## Unverified Categories`";

const matches = (text, re) => String(text).split(/\r?\n/).map((l) => re.exec(l)).filter(Boolean);
const logSteps = (cats, note) => cats.map((x) => step(`Append the category ${x.token} to ${LOG}${note ? ` with the annotation \`${note}\`` : ""}.`));
const noteLines = (s) => s.notes.map((n) => line("PREFLIGHT_NOTE", n));

// readPreflight(r) -> {kv, rc, cats: [{token, question}], notes, open}; blocked when a field is missing.
function readPreflight(r) {
  need(r.code === 0, whyOf(PREFLIGHT, r));
  const kv = parseKv(r.out);
  need(kv.PREFLIGHT && /^\d+$/.test(kv.GATE_RC || "") && kv.RUN_TL4, "the preflight printed no RUN_TL4, GATE_RC or PREFLIGHT");
  return {
    kv, rc: Number(kv.GATE_RC),
    cats: matches(r.out, /^CATEGORY: ([^\t]+)\tQUESTION: (.*)$/).map((m) => ({ token: m[1], question: m[2] })),
    notes: matches(r.out, /^PREFLIGHT_NOTE=(.*)$/).map((m) => m[1]),
    open: matches(r.out, /^THIS_PR_OPEN: (.*)$/).map((m) => m[1]).join("\n"),
  };
}

// decide(tl4, s) -> {ask: "gate"|"single"|"multi"} or {before: [items to carry out before the presentation]}
function decide(tl4, s) {
  if (tl4 === "OFF") {
    return { before: s.rc === 2 || s.rc === 3 ? [step("Emit one stderr warning that the verification gate could not run; log no category.")]
      : logSteps(s.cats, "skipped: RUN_TL4=off (TL4 verification not enabled)") };
  }
  if (nobodyAnswers()) {
    return { before: [s.rc === 3 && step("Emit a warning that the verification gate could not run."),
      ...s.cats.map((x) => step(`Emit on stderr \`WARNING: verification-gate category ${x.token} not interactively confirmed (non-interactive mode).\``)), ...logSteps(s.cats)] };
  }
  if (s.rc === 3) return { ask: "gate" };
  if (s.cats.length === 0) return { before: [] };
  return { ask: s.cats.length === 1 ? "single" : "multi" };
}

const QUESTIONS = {
  gate: () => ({ id: SINGLE, question: "Verification gate could not run — proceed anyway?", options: ["Yes", "No"] }),
  single: (s) => ({ id: SINGLE, question: s.cats[0].question, options: ["Yes — verified", "No — skip verification this time"] }),
  multi: (s) => ({ id: MULTI, question: "Which of these did you verify?", options: [...s.cats.map((x) => x.question), "Skip all — proceed without verification"] }),
};

const prLineOf = (out) => (/^pr: .+$/m.exec(out) || [""])[0].trim();
const NO_PR_LINE = "pr-link printed no `pr:` line";
const NO_PR_LINE_HINT = "Follow the GUIDANCE lines; write neither the line nor the PR URL, and echo no sentinel.";
const presentation = (s, pr) => [...noteLines(s), { kind: "raw", text: pr },
  s.notes.length > 0 && step("Write the text after PREFLIGHT_NOTE= verbatim on its own line right before the `pr:` line."),
  step("Write the `pr:` line above verbatim as the last line of the reply and end the turn there; never print the dialog's staged files or `pr=` line in chat."),
  step("When the Stop hook's continue does not come: wait for the user's reply, then write the line again and end the turn."),
  step("Go on only after that continue (under WORKFLOW_OFF: after the user's reply).")];

const WEB_MERGE_STEPS = [step("Raise no question and emit no sentinel: the human's merge on the web is the only approval."),
  step("In the reply that starts the wait, write the PR URL, then the text after PREFLIGHT_NOTE= verbatim on its own line, outside any code fence.")];

const reasonOf = (input) => {
  need(isObject(input) && isText(input.reason), "the input needs reason");
  return input.reason;
};
const echoBody = (reason) => [step("Run the line below as its own Bash call; set its `description` to the same sentence, PR URL included."),
  run(sentinel("WORKFLOW_USER_VERIFIED", reason)),
  step("When a hook denies the echo: follow the exits the denial names."),
  step("Allow: proceed to /merge-to-main."),
  step("Deny: answer the user's comment and end the turn; echo again only when the Stop hook asks for it.")];

module.exports = { PREFLIGHT, PR_LINK, logSteps, noteLines, readPreflight, decide, QUESTIONS, prLineOf, NO_PR_LINE, NO_PR_LINE_HINT, presentation, WEB_MERGE_STEPS, reasonOf, echoBody };

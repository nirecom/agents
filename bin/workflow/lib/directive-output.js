"use strict";
// Shared directive output layer (#3275): the KEY=VALUE lines next-step and workflow-init print,
// the RUN= line, and the per-ACTION meaning sentence next-step puts first in NEXT_HINT.
// Leaf module: no require; every function returns a string and writes nothing.

// One sentence per ACTION kind. No "'" (NEXT_HINT is single-quoted) and no newline.
const ACTION_MEANINGS = Object.freeze({
  invoke: "ACTION=invoke: run NEXT_SKILL now without asking the user; confirm only at a CONFIRM_* gate, the USER_VERIFIED dialog of /get-release-approval, or an in-skill AskUserQuestion.",
  done: "ACTION=done: the workflow needs nothing more; proceed to session close.",
  blocked: "ACTION=blocked: do not proceed; recover as this hint says.",
  abort: "ACTION=abort: the workflow cannot go on as is; recover as this hint says.",
  paused: "ACTION=paused: this is a deliberate quiet state, not a failure to recover from.",
});

function withMeaning(action, hint) {
  const meaning = Object.prototype.hasOwnProperty.call(ACTION_MEANINGS, action) ? ACTION_MEANINGS[action] : "";
  if (!meaning) return hint || "";
  return hint ? meaning + " " + hint : meaning;
}

function formatLines(pairs) {
  return pairs.map(([key, value]) => key + "=" + value + "\n").join("");
}

// The 4-line contract (NEXT_HINT / REASON single-quoted), then SKIP_HINT, WAIT and the
// non-empty extra lines, each only when set.
function formatContract(c) {
  let out =
    "ACTION=" + c.action + "\n" +
    "NEXT_SKILL=" + (c.skill || "") + "\n" +
    "NEXT_HINT='" + (c.hint || "") + "'\n" +
    "REASON='" + (c.reason || "") + "'\n";
  if (c.skipHint) out += "SKIP_HINT=" + c.skipHint + "\n";
  if (c.wait) out += "WAIT=" + c.wait + "\n";
  for (const line of c.extraLines || []) {
    if (line) out += line + "\n";
  }
  return out;
}

// QUESTION and OPTIONS_DISPLAY carry third-party text (issue titles): no raw space, pipe or newline.
function percentEncode(str) {
  return encodeURIComponent(str);
}

function formatAskUser(a) {
  return formatLines([
    ["ACTION", "ask_user"],
    ["CHECKPOINT", a.checkpoint],
    ["QUESTION", percentEncode(a.question)],
    ["ASK_ID", a.askId],
    ["OPTIONS_DISPLAY", percentEncode(a.optionsDisplay)],
  ]);
}

// One command the model runs as its own Bash call; an embedded line break would inject a second line.
function formatRunLine(cmd) {
  if (/[\r\n]/.test(cmd)) throw new Error("formatRunLine: command holds a line break");
  return "RUN=" + cmd + "\n";
}

// How the model runs RUN= lines; drivers put it in NEXT_HINT (no "'", no newline).
const RUN_LINES_RULE = "Run the RUN lines in order, top-down, each as its own standalone Bash call; stop at the first one that fails.";

module.exports = { ACTION_MEANINGS, RUN_LINES_RULE, withMeaning, formatContract, formatAskUser, formatLines, formatRunLine, percentEncode };

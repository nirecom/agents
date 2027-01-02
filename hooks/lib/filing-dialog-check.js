"use strict";
// hooks/lib/filing-dialog-check.js — is this AskUserQuestion a filing-approval dialog, and is it the
// payload a script issued? (#3329) Only an issued payload can record an approval, so a reworded one is
// denied with the payload to pass instead, and with a way out for the user.

const { isApprovalDialog, FINAL_LIST_ID, CONFIRM_GATE_ID } = require("./finding-approval/keys");
const { normalizeText, readIssued } = require("./finding-approval/issued");

const listOf = (v) => (Array.isArray(v) ? v : []);
const shapeOf = (questions) => JSON.stringify(listOf(questions).map((q) => [
  normalizeText(q && q.question), Boolean(q && q.multiSelect),
  listOf(q && q.options).map((o) => [normalizeText(o && o.label), normalizeText(o && o.description)]),
]));

function scriptFor(dialogId) {
  if (dialogId === FINAL_LIST_ID) return "`bin/worktree-notes-triage.js consult dialog` (one item: `bin/filing-approval-dialog final-list-item`)";
  return `\`bin/filing-approval-dialog ${dialogId === CONFIRM_GATE_ID ? "confirm-gate" : "blocking-file"}\``;
}

function denyReason(dialogId, entry, why) {
  const head = `Filing-approval dialog ${dialogId}: ${why}. Only the payload its script printed can record the user's approval.`;
  const script = `${scriptFor(dialogId)} and pass its output to AskUserQuestion unchanged, metadata included.`;
  // A typed /issue-create never approves a filing nobody reviewed (#3342).
  const wayOut = entry && entry.unreviewed_sha256
    ? "run /issue-create again from its start; its driver asks for this approval again."
    : "ask the user to type /issue-create; that approves one filing without this dialog.";
  if (!entry) return [head, `Run ${script}`, `If the script cannot run, ${wayOut}`].join("\n");
  return [
    head,
    "Call AskUserQuestion again now with exactly this input, metadata included:",
    JSON.stringify({ questions: entry.questions, metadata: { source: entry.dialog_id } }),
    `If that input is out of date, run ${script}`,
    `If neither works, ${wayOut}`,
  ].join("\n");
}

// checkFilingDialog(sid, toolInput, nowMs) -> {kind: "other"} | {kind: "issued", entry} | {kind: "deny", reason}.
// Throws when the issued records cannot be read; the caller lets the dialog through without a pending row.
function checkFilingDialog(sid, toolInput, nowMs) {
  const meta = toolInput.metadata && typeof toolInput.metadata === "object" ? toolInput.metadata : {};
  const issued = readIssued(sid, nowMs);
  const shape = shapeOf(toolInput.questions);
  const same = (e) => shapeOf(e.questions) === shape;
  if (!isApprovalDialog(meta.source)) {
    const entry = issued.find(same);
    if (!entry) return { kind: "other" };
    return { kind: "deny", reason: denyReason(entry.dialog_id, entry, "metadata.source is missing or changed") };
  }
  const own = issued.filter((e) => e.dialog_id === meta.source);
  const entry = own.find(same);
  if (entry) return { kind: "issued", entry };
  return { kind: "deny", reason: denyReason(meta.source, own[0], own[0] ? "the questions differ from the issued payload" : "no script issued this payload") };
}

module.exports = { checkFilingDialog };

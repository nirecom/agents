#!/usr/bin/env node
// UserPromptSubmit hook — records what the user typed for the filing approval (#2019, #3329).
// A new user input replaces the prompt id first, which ends every earlier approval, and only then
// reads the transcript for the row it appends. A message that is not the user's changes nothing; a
// late answer to a closed dialog keeps the id. Fail-open: every error path exits 0.
// Contract: docs/architecture/claude-code/filing-approval.md.
"use strict";

const fs = require("fs");
const { readHookInput } = require("./lib/read-stdin");

const SID_RE = /^[A-Za-z0-9_-]+$/;
const FILING_SKILL = "issue-create";

// The unanswered dialogs a user saw, newest first.
function openDialogs(store, sid) {
  const rows = store.readRows(sid);
  const answered = store.answeredIds(rows);
  return rows.filter((r) => store.isHumanPending(r) && !answered.has(r.tool_use_id)).reverse();
}

function recordDeferred(store, sid, prompt) {
  const promptId = store.readPromptId(sid);
  if (!promptId) return;
  const reply = require("./lib/finding-approval/deferred").deferredReply(prompt, openDialogs(store, sid));
  if (!reply) return;
  store.appendEvent(sid, promptId, "deferred", {
    tool_use_id: reply.pending.tool_use_id, records: reply.records, shown_keys: reply.pending.issued.shown_keys || [],
  });
}

function recordFor(store, sid, input, previousId) {
  const { typedCommand, utterance, closedDialogUtterance } = require("./lib/finding-approval/answer");
  // Only the typed words may approve or name a command: IDE context holds repository text the user
  // did not write. An unreadable wrapper leaves no typed words, so it approves nothing.
  const text = require("./lib/leading-wrapper").typedWords(input.prompt);
  // A command opens the message: a command line quoted further down is not one.
  if (/^(?:<command-(?:message|name)>|\/)/.test(text)
    && require("./lib/prompt-invokes-skill").promptInvokesSkill(text, FILING_SKILL)) return typedCommand();
  const context = require("./lib/filing-utterance-context").readUtteranceContext(input.transcript_path, input.prompt);
  const closed = context.lastToolUseId && openDialogs(store, sid)
    .find((p) => p.prompt_id === previousId && p.tool_use_id === context.lastToolUseId && p.issued);
  if (closed) return closedDialogUtterance(closed.dialog_id, closed.issued, text);
  return utterance({ via: "prompt", text, context: context.text });
}

function run(input) {
  const sid = input && typeof input.session_id === "string" ? input.session_id : "";
  if (!SID_RE.test(sid) || typeof input.prompt !== "string") return;
  const { classifyPrompt, isDeferredAnswer } = require("./lib/prompt-origin");
  const store = require("./lib/finding-approval/store");
  const origin = classifyPrompt(input.prompt);
  if (origin === "non-user") return;
  if (origin === "user" && isDeferredAnswer(input.prompt)) return recordDeferred(store, sid, input.prompt);
  const previousId = store.readPromptId(sid);
  const promptId = store.replacePromptId(sid);
  if (!promptId) {
    if (previousId) store.appendEvent(sid, previousId, "void", {});
    return;
  }
  if (origin === "user") store.appendEvent(sid, promptId, "prompt", { record: recordFor(store, sid, input, previousId) });
}

if (require.main === module) {
  try {
    const r = readHookInput();
    if (r.kind === "ok") run(r.input);
  } catch (_e) { /* fail-open */ }
  try { fs.writeSync(1, JSON.stringify({}) + "\n"); } catch (_e) { /* fail-open */ }
}

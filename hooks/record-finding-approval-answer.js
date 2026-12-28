#!/usr/bin/env node
// PostToolUse(AskUserQuestion) hook — records the user's answer to a filing-approval dialog (#2019, #3329).
// Pairs the answer with the pending row pre-tool-use-askuser-jev.js left for this tool_use_id and
// appends one `answer` row under that row's prompt id. No human pending row, or no answer in the
// response: nothing is written. Fail-open for the tool: always exit 0.
// Contract: docs/architecture/claude-code/filing-approval.md.
"use strict";

const fs = require("fs");
const { readHookInput } = require("./lib/read-stdin");

const SID_RE = /^[A-Za-z0-9_-]+$/;

function run(input) {
  if (!input || input.tool_name !== "AskUserQuestion") return;
  const sid = typeof input.session_id === "string" ? input.session_id : "";
  const toolUseId = typeof input.tool_use_id === "string" ? input.tool_use_id : "";
  if (!SID_RE.test(sid) || !toolUseId) return;
  const store = require("./lib/finding-approval/store");
  const { recordsOf, isObj } = require("./lib/finding-approval/answer");
  const response = isObj(input.tool_response) ? input.tool_response : {};
  if (!isObj(response.answers)) return;
  const toolInput = isObj(input.tool_input) ? input.tool_input : {};
  const annotations = [response.annotations, toolInput.annotations];
  const noted = annotations.some((a) => isObj(a)
    && Object.values(a).some((v) => isObj(v) && typeof v.notes === "string" && v.notes.trim() !== ""));
  // A closed dialog hands over no answer; a row for it would hide the answer that arrives later.
  if (Object.keys(response.answers).length === 0 && !noted) return;
  const pending = store.readRows(sid).find((r) => store.isHumanPending(r) && r.tool_use_id === toolUseId);
  if (!pending || !isObj(pending.issued)) return;
  const records = recordsOf({
    dialogId: pending.dialog_id, issued: pending.issued, answers: response.answers, annotations,
  });
  store.appendEvent(sid, pending.prompt_id, "answer", { tool_use_id: toolUseId, records });
}

if (require.main === module) {
  try {
    const r = readHookInput();
    if (r.kind === "ok") run(r.input);
  } catch (_e) { /* fail-open: the shown finding simply has no approval */ }
  try { fs.writeSync(1, JSON.stringify({}) + "\n"); } catch (_e) { /* fail-open */ }
}

module.exports = { run };

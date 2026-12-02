#!/usr/bin/env node
// PostToolUse(AskUserQuestion) hook (#3170 S4-3): takes the upstream-b pending entry
// pre-tool-use-askuser-jev.js left for this tool_use_id. A human answer (route not `answered`, no
// answers in the input) to the upstream-inconsistency dialog writes one upstream_b_choice event per
// question answered B; anything else writes nothing beyond removing the pending entry.
// Fail-open for the tool: always exit 0. Contract: workflow-state/upstream-b/record.js.
"use strict";

const fs = require("fs");
const { readHookInput } = require("./lib/read-stdin");

const SID_RE = /^[A-Za-z0-9_-]+$/;

function run(input) {
  if (!input || input.tool_name !== "AskUserQuestion") return;
  const sid = typeof input.session_id === "string" ? input.session_id : "";
  const toolUseId = typeof input.tool_use_id === "string" ? input.tool_use_id : "";
  if (!SID_RE.test(sid) || !toolUseId) return;
  const ap = require("./lib/askuser-pending");
  const store = ap.pendingStore(ap.UPSTREAM_B_PENDING_KIND);
  const p = store.takePendingAndRecord(sid, toolUseId, null);
  if (!p || p.route === "answered" || p.input_had_answers !== false) return;
  const resp = input.tool_response && typeof input.tool_response === "object" ? input.tool_response : {};
  const batch = require("./workflow-state/upstream-b/record").bEventsFor({
    payload: p.payload, questions: p.questions, answers: resp.answers, toolUseId,
  });
  if (batch.length === 0) return;
  const { appendEvents } = require("./workflow-state/state-io/events");
  // An absent state reads as an empty stream: nothing to record against, and no state file is created.
  appendEvents(sid, (events) => (events.length === 0 ? [] : batch), { origin: "record-upstream-b-answer" });
}

if (require.main === module) {
  try {
    const r = readHookInput();
    if (r.kind === "ok") run(r.input);
  } catch (_e) { /* fail-open */ }
  try { fs.writeSync(1, JSON.stringify({}) + "\n"); } catch (_e) { /* fail-open */ }
}

module.exports = { run };

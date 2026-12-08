#!/usr/bin/env node
"use strict";
// PreToolUse(AskUserQuestion) hook (#2764): the dialog carries metadata.source=<dialog ID>. When
// the classification table rates the ID low, the session is on a step the ID declares, and Jev is
// confident which option the user would pick for every question, answer it for the user (allow +
// updatedInput: the original input plus the answers). Otherwise print nothing, so the dialog
// reaches the user. Every call identified as AskUserQuestion leaves one route record
// (askuser-routes.jsonl). Fail-open on every error.

// Taken before anything loads load-env, as every Jev entrypoint does (test-overrides.js).
const JEV_OVERRIDES = require("./lib/jev/test-overrides").captureTestOverrides(process.env);

// #2019 S1-3: for a finding-approval dialog, leave a pending entry the PostToolUse writer pairs by
// tool_use_id. A failed write changes nothing about the dialog; it only means no approval.
function recordApprovalPending(input, toolInput, route) {
  try {
    const fa = require("./lib/finding-approval");
    const meta = toolInput.metadata && typeof toolInput.metadata === "object" ? toolInput.metadata : {};
    const sid = typeof input.session_id === "string" ? input.session_id : "";
    if (!fa.isApprovalDialog(meta.source) || !/^[A-Za-z0-9_-]+$/.test(sid)) return;
    if (typeof input.tool_use_id !== "string" || !input.tool_use_id) return;
    fa.addPending(sid, {
      tool_use_id: input.tool_use_id, dialog_id: meta.source, route: String(route),
      input_had_answers: toolInput.answers != null, at: new Date().toISOString(),
    });
  } catch (_e) { /* fail-closed for approval, fail-open for the tool */ }
}

// #3170 S4-3: for the upstream-inconsistency dialog, leave a pending entry (its own file) that
// record-upstream-b-answer.js pairs by tool_use_id; the payload is decoded there.
function recordUpstreamBPending(input, toolInput, dialogId, route) {
  try {
    const src = require("./lib/upstream-b-source");
    const sid = typeof input.session_id === "string" ? input.session_id : "";
    if (dialogId !== src.DIALOG_ID || !/^[A-Za-z0-9_-]+$/.test(sid)) return;
    if (typeof input.tool_use_id !== "string" || !input.tool_use_id) return;
    const meta = toolInput.metadata && typeof toolInput.metadata === "object" ? toolInput.metadata : {};
    const ap = require("./lib/askuser-pending");
    const store = ap.pendingStore(ap.UPSTREAM_B_PENDING_KIND);
    store.addPending(sid, {
      tool_use_id: input.tool_use_id, dialog_id: dialogId, payload: typeof meta.source === "string" ? meta.source : null,
      questions: Array.isArray(toolInput.questions) ? toolInput.questions : [], route: String(route),
      input_had_answers: toolInput.answers != null, at: new Date().toISOString(),
    });
  } catch (_e) { /* no pending entry means no B record */ }
}

// #3249 S2-2: for the accept dialog, leave a pending entry (its own file) that record-accept-answer.js
// pairs by tool_use_id; the payload is decoded there.
function recordAcceptAnswerPending(input, toolInput, dialogId, route) {
  try {
    const src = require("./lib/accept-answer-source");
    const sid = typeof input.session_id === "string" ? input.session_id : "";
    if (dialogId !== src.DIALOG_ID || !/^[A-Za-z0-9_-]+$/.test(sid)) return;
    if (typeof input.tool_use_id !== "string" || !input.tool_use_id) return;
    const meta = toolInput.metadata && typeof toolInput.metadata === "object" ? toolInput.metadata : {};
    const ap = require("./lib/askuser-pending");
    const store = ap.pendingStore(ap.ACCEPT_ANSWER_PENDING_KIND);
    store.addPending(sid, {
      tool_use_id: input.tool_use_id, dialog_id: dialogId, payload: typeof meta.source === "string" ? meta.source : null,
      questions: Array.isArray(toolInput.questions) ? toolInput.questions : [], route: String(route),
      input_had_answers: toolInput.answers != null, at: new Date().toISOString(),
    });
  } catch (_e) { /* no pending entry means no accept answer */ }
}

async function main() {
  const r = require("./lib/read-stdin").readHookInput();
  if (r.kind !== "ok" || !r.input || r.input.tool_name !== "AskUserQuestion") return;
  const input = r.input;
  const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  // Only the hook input's own session_id counts: a fallback (transcript name, env) would route a
  // call without one past no-sid with a guessed session.
  let sid = null;
  if (typeof input.session_id === "string" && input.session_id) {
    try {
      sid = require("./workflow-state").resolveSessionId({
        sessionIdFromInput: input.session_id,
        transcriptPath: input.transcript_path,
      });
    } catch (_e) { sid = null; }
  }
  const d = await require("./lib/askuser-jev-decide").decide({
    sid, transcriptPath: input.transcript_path, questions: toolInput.questions, metadata: toolInput.metadata,
    overrides: JEV_OVERRIDES,
  });
  require("./lib/askuser-route-log").recordRoute({
    sessionId: sid, dialogId: d.dialogId, route: d.route, step: d.step, jevCalled: d.jevCalled,
  });
  recordApprovalPending(input, toolInput, d.route);
  recordUpstreamBPending(input, toolInput, d.dialogId, d.route);
  recordAcceptAnswerPending(input, toolInput, d.dialogId, d.route);
  if (d.route !== "answered" || !d.answers) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      permissionDecisionReason: "Jev answered the dialog from the conversation (pre-tool-use-askuser-jev.js)",
      updatedInput: Object.assign({}, toolInput, { answers: d.answers }),
    },
  }) + "\n");
}

main().then(() => process.exit(0), () => process.exit(0));

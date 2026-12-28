#!/usr/bin/env node
"use strict";
// PreToolUse(AskUserQuestion) hook (#2764): the dialog carries metadata.source=<dialog ID>. When
// the classification table rates the ID low, the session is on a step the ID declares, and Jev is
// confident which option the user would pick for every question, answer it for the user (allow +
// updatedInput: the original input plus the answers). Otherwise print nothing, so the dialog
// reaches the user. Every call identified as AskUserQuestion leaves one route record
// (askuser-routes.jsonl), except a filing-approval dialog denied because no script issued it (#3329).
// Fail-open on every error.

// Taken before anything loads load-env, as every Jev entrypoint does (test-overrides.js).
const JEV_OVERRIDES = require("./lib/jev/test-overrides").captureTestOverrides(process.env);

// #3329: the user's latest input id and the issued-payload check of a filing-approval dialog, taken
// before Jev so that a prompt arriving meanwhile is not credited with this dialog. Any error lets the
// dialog through without a pending row, so nothing is approved by it.
function checkApprovalDialog(input, toolInput) {
  try {
    const sid = typeof input.session_id === "string" ? input.session_id : "";
    if (!/^[A-Za-z0-9_-]+$/.test(sid)) return { kind: "other" };
    const { isApprovalDialog } = require("./lib/finding-approval/keys");
    const meta = toolInput.metadata && typeof toolInput.metadata === "object" ? toolInput.metadata : {};
    const promptId = isApprovalDialog(meta.source) ? require("./lib/finding-approval/store").ensurePromptId(sid) : null;
    return { promptId, sid, ...require("./lib/filing-dialog-check").checkFilingDialog(sid, toolInput, Date.now()) };
  } catch (_e) {
    return { kind: "other" };
  }
}

// #2019 S1-3: the pending row the PostToolUse writer pairs by tool_use_id. A failed write changes
// nothing about the dialog; it only means no approval.
function recordApprovalPending(input, toolInput, check, route) {
  if (check.kind !== "issued" || !check.promptId) return;
  if (typeof input.tool_use_id !== "string" || !input.tool_use_id) return;
  try {
    require("./lib/finding-approval/store").appendEvent(check.sid, check.promptId, "pending", {
      tool_use_id: input.tool_use_id, dialog_id: check.entry.dialog_id, route: String(route),
      input_had_answers: toolInput.answers != null, issued: { ...check.entry, questions: toolInput.questions },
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

async function main() {
  const r = require("./lib/read-stdin").readHookInput();
  if (r.kind !== "ok" || !r.input || r.input.tool_name !== "AskUserQuestion") return;
  const input = r.input;
  const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  const check = checkApprovalDialog(input, toolInput);
  if (check.kind === "deny") {
    process.stdout.write(JSON.stringify(require("./lib/permission-decision-output").deny(check.reason)) + "\n");
    return;
  }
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
  recordApprovalPending(input, toolInput, check, d.route);
  recordUpstreamBPending(input, toolInput, d.dialogId, d.route);
  if (d.route !== "answered" || !d.answers) return;
  // #3262: allow goes through the guarded builder, like every PreToolUse allow.
  process.stdout.write(JSON.stringify(require("./lib/permission-decision-output").allow(
    { input },
    "Jev answered the dialog from the conversation (pre-tool-use-askuser-jev.js)",
    { updatedInput: Object.assign({}, toolInput, { answers: d.answers }) },
  )) + "\n");
}

main().then(() => process.exit(0), () => process.exit(0));

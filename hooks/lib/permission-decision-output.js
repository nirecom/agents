"use strict";
// hooks/lib/permission-decision-output.js — the one builder of a PreToolUse permission-decision
// output (#2676). Gate 1 (b) kept the legacy {decision:"approve"} as a working allow, so approve
// keeps that shape; none() never carries a decision, so "no decision" never reads as approve.
// #3262: approve / allow skip the permissions.ask prompt, so both take ctx = { input, release? } first
// and go through hooks/lib/ask-protected-guard.js. A call carrying an ask-protected sentinel outside a
// declared release, or a missing ctx, yields none() instead (fail-safe: a prompt, never a silent allow),
// and an updatedInput is dropped with it — a rewrite without an approval is never handed on.

const { permits } = require("./ask-protected-guard");

const EVENT = "PreToolUse";
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// extras: { systemMessage?, additionalContext?, updatedInput? } — blank values are dropped;
// updatedInput rides only on a permission hookSpecificOutput and only as a plain object.
function withExtras(base, extras, specific) {
  const out = { ...base };
  const message = extras && typeof extras.systemMessage === "string" && extras.systemMessage !== "" ? extras.systemMessage : null;
  const context = extras && typeof extras.additionalContext === "string" && extras.additionalContext !== "" ? extras.additionalContext : null;
  if (message !== null) out.systemMessage = message;
  const hookSpecificOutput = specific ? { ...specific } : null;
  if (hookSpecificOutput && extras && isPlainObject(extras.updatedInput)) hookSpecificOutput.updatedInput = extras.updatedInput;
  if (context !== null) {
    if (hookSpecificOutput) hookSpecificOutput.additionalContext = context;
    else out.hookSpecificOutput = { hookEventName: EVENT, additionalContext: context };
  }
  if (hookSpecificOutput) out.hookSpecificOutput = hookSpecificOutput;
  return out;
}

const permission = (permissionDecision, reason) =>
  ({ hookEventName: EVENT, permissionDecision, permissionDecisionReason: String(reason == null ? "" : reason) });

function deny(reason) {
  const text = String(reason == null ? "" : reason);
  return { decision: "block", reason: text, hookSpecificOutput: permission("deny", text) };
}

const none = (extras) => withExtras({}, extras && { systemMessage: extras.systemMessage, additionalContext: extras.additionalContext }, null);

// guarded(ctx) — true only when ctx names the call and the ask-protected guard permits it.
const guarded = (ctx) => isPlainObject(ctx) && permits(ctx.input, { release: ctx.release });

// A rewritten tool_input is what actually runs, so it passes the same guard as the original call.
const guardedRewrite = (ctx, extras) => !(extras && isPlainObject(extras.updatedInput))
  || guarded({ input: { ...ctx.input, tool_input: extras.updatedInput }, release: ctx.release });

const ask = (reason, extras) => withExtras({}, extras, permission("ask", reason));
const allow = (ctx, reason, extras) => (guarded(ctx) && guardedRewrite(ctx, extras)
  ? withExtras({}, extras, permission("allow", reason)) : none(extras));
const approve = (ctx, extras) => (guarded(ctx) ? withExtras({ decision: "approve" }, extras, null) : none(extras));

module.exports = { deny, ask, allow, approve, none };

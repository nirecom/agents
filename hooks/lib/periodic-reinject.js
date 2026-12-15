"use strict";
// Periodic re-injection on the tool-call count (#2731 R1, #3228 S7, #3280): shared by every payload the reinject
// hook carries. The directive delivery ledger (directive-ledger.js) decides each PostToolUse; a due call emits
// the active periodic payloads once (prefixed by CORRECTION_LINE when an English reply made it due), and
// UserPromptSubmit only resets the count. A payload marked `once` (#3056 branch B) never rides the periodic
// output: armOnce names it in pendingOnce, and the next PostToolUse or UserPromptSubmit emits it once. Its
// active / render run outside the lock and only while it is pending. SessionStart calls resetCount after its
// own injection; PostCompact (and SessionStart source=compact) call armOnce.

const L = require("./directive-ledger");
const { readSidecar } = require("./control-sidecar");
const { isSubagentCall } = require("./subagent-detect");

const { INTERVAL_CALLS, SIDECAR, resetCount, armOnce } = L;
const EVENTS = ["UserPromptSubmit", "PostToolUse"];

const renderAll = (list, sid) => list.map((p) => p.render(sid)).filter((t) => typeof t === "string" && t).join("\n");

// onceState(payloads, pending, sid) -> {consume, texts}: rendered names (emit) and inactive names (drop
// silently) are consumed; a throw or an empty text keeps the name pending for the next call.
function onceState(payloads, pending, sid) {
  const consume = [];
  const texts = new Map();
  for (const p of payloads) {
    if (!p.once || !pending.includes(p.name)) continue;
    try {
      if (!p.active(sid)) { consume.push(p.name); continue; }
      const t = p.render(sid);
      if (typeof t === "string" && t) { consume.push(p.name); texts.set(p.name, t); }
    } catch (_e) { /* held for the next call */ }
  }
  return { consume, texts };
}

// run(input, payloads) -> the additionalContext to emit, or null. payloads: [{name, once?, active(sid), render(sid)}].
function run(input, payloads) {
  if (!input || typeof input !== "object") return null;
  const sid = input.session_id;
  if (typeof sid !== "string" || !sid) return null;
  if (!EVENTS.includes(input.hook_event_name)) return null;
  if (isSubagentCall(input)) return null;
  const periodic = payloads.filter((p) => !p.once && p.active(sid));
  const pending = L.pendingOf(readSidecar(sid, SIDECAR) || {});
  if (periodic.length === 0 && pending.length === 0) return null;

  const once = onceState(payloads, pending, sid);
  const r = L.settleReinject(input, { consume: once.consume });
  if (!r) return null;
  const parts = [];
  if (r.emit) {
    const text = renderAll(periodic, sid);
    if (text) parts.push(r.call.correction ? `${require("./english-reply-detect").CORRECTION_LINE}\n${text}` : text);
  }
  for (const n of r.onceEmitted) if (once.texts.has(n)) parts.push(once.texts.get(n));
  return parts.join("\n") || null;
}

module.exports = { INTERVAL_CALLS, SIDECAR, resetCount, armOnce, run };

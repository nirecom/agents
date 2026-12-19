"use strict";
// Periodic re-injection on the tool-call count (#2731 R1, #3228 S7, #3280): shared by every payload the reinject
// hook carries. The directive delivery ledger (directive-ledger.js) decides each PostToolUse; a due call emits
// the active periodic payloads once (prefixed by CORRECTION_LINE when an English reply made it due), and
// UserPromptSubmit only resets the count. A payload marked `once` (#3056 branch B) never rides the periodic
// output: armOnce names it in pendingOnce, and the next PostToolUse or UserPromptSubmit emits it once. Its
// active / render run outside the lock and only while it is pending. SessionStart calls resetCount after its
// own injection; PostCompact (and SessionStart source=compact) call armOnce.
// A payload marked `queue` (#3056 p3) owns its own store: on every PostToolUse or UserPromptSubmit, after the
// once and periodic text, its take(sid) yields the next queued chunk, if any.

const L = require("./directive-ledger");
const { readSidecar } = require("./control-sidecar");
const { isSubagentCall } = require("./subagent-detect");

const { INTERVAL_CALLS, SIDECAR, resetCount, armOnce } = L;
const EVENTS = ["UserPromptSubmit", "PostToolUse"];

const renderAll = (list, sid) => list.map((p) => p.render(sid)).filter((t) => typeof t === "string" && t).join("\n");

// onceState(payloads, pending, sid) -> {consume, texts}: rendered names (emit), inactive names and names whose
// render gives false (nothing to print here, e.g. the text went to a queue) are consumed; a throw or an empty
// text keeps the name pending for the next call.
function onceState(payloads, pending, sid) {
  const consume = [];
  const texts = new Map();
  for (const p of payloads) {
    if (!p.once || !pending.includes(p.name)) continue;
    try {
      if (!p.active(sid)) { consume.push(p.name); continue; }
      const t = p.render(sid);
      if (t === false) consume.push(p.name);
      else if (typeof t === "string" && t) { consume.push(p.name); texts.set(p.name, t); }
    } catch (_e) { /* held for the next call */ }
  }
  return { consume, texts };
}

// takeAll(list, sid) -> one chunk of each queue payload (#3056 p3), joined; a failing take gives nothing.
function takeAll(list, sid) {
  return list.map((p) => {
    try { return p.take(sid); } catch { return null; }
  }).filter((t) => typeof t === "string" && t).join("\n");
}

// ledgerTexts(input, sid, payloads) -> the periodic + once texts, or null when the ledger could not settle.
function ledgerTexts(input, sid, payloads) {
  const periodic = payloads.filter((p) => !p.once && !p.queue && p.active(sid));
  const pending = L.pendingOf(readSidecar(sid, SIDECAR) || {});
  if (periodic.length === 0 && pending.length === 0) return [];

  const once = onceState(payloads, pending, sid);
  const r = L.settleReinject(input, { consume: once.consume });
  if (!r) return null;
  const parts = [];
  if (r.emit) {
    const text = renderAll(periodic, sid);
    if (text) parts.push(r.call.correction ? `${require("./english-reply-detect").CORRECTION_LINE}\n${text}` : text);
  }
  for (const n of r.onceEmitted) if (once.texts.has(n)) parts.push(once.texts.get(n));
  return parts;
}

// run(input, payloads) -> the additionalContext to emit, or null. payloads: [{name, once?, active(sid), render(sid)}]
// and queue payloads [{name, queue:true, take(sid)}]. Queue chunks go last: a once payload that queues its own
// rest (the PM duties) has its first chunk taken the same event. An unsettled ledger takes no chunk, because the
// once payload stays pending and would queue the same chunk again.
function run(input, payloads) {
  if (!input || typeof input !== "object") return null;
  const sid = input.session_id;
  if (typeof sid !== "string" || !sid) return null;
  if (!EVENTS.includes(input.hook_event_name)) return null;
  if (isSubagentCall(input)) return null;
  const parts = ledgerTexts(input, sid, payloads);
  if (!parts) return null;
  const queued = takeAll(payloads.filter((p) => p.queue), sid);
  return [...parts, queued].filter(Boolean).join("\n") || null;
}

module.exports = { INTERVAL_CALLS, SIDECAR, resetCount, armOnce, run };

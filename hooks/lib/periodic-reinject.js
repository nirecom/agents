"use strict";
// Periodic re-injection on transcript growth (#2731 R1, #3228 S7): shared by every payload the reinject
// hook carries. PostToolUse emits the active periodic payloads once the transcript has grown by REINJECT_BYTES
// since the baseline; UserPromptSubmit and a shrunk or unknown baseline only reset it. A payload marked `once`
// (#3056 branch B) never rides the periodic output: armOnce names it in pendingOnce, and the next PostToolUse or
// UserPromptSubmit emits it once and clears the name. SessionStart calls resetBaseline after its own injection;
// PostCompact (and SessionStart source=compact) call armOnce. Every baseline write keeps pendingOnce.
// Baseline: <WORKFLOW_STATE_DIR>/<sid>.control/conv-lang-reinject.json (name kept from #2731).

const fs = require("fs");
const { readSidecar, writeSidecar } = require("./control-sidecar");
const { isSubagentCall } = require("./subagent-detect");

const REINJECT_BYTES = 128 * 1024;
const SIDECAR = "conv-lang-reinject.json";
const EVENTS = ["UserPromptSubmit", "PostToolUse"];

const pendingOf = (car) => (car && Array.isArray(car.pendingOnce) ? car.pendingOnce.filter((n) => typeof n === "string") : []);
const sidecarOf = (baselineBytes, pending) => (pending.length ? { baselineBytes, pendingOnce: pending } : { baselineBytes });

// writeBaseline(sid, transcriptPath, extraNames) -> true when the current size (and pendingOnce) was written.
function writeBaseline(sid, transcriptPath, extraNames) {
  try {
    if (typeof sid !== "string" || !sid || typeof transcriptPath !== "string" || !transcriptPath) return false;
    const size = fs.statSync(transcriptPath).size;
    const pending = pendingOf(readSidecar(sid, SIDECAR));
    for (const n of extraNames) if (typeof n === "string" && n && !pending.includes(n)) pending.push(n);
    return writeSidecar(sid, SIDECAR, sidecarOf(size, pending));
  } catch {
    return false;
  }
}

// resetBaseline(sid, transcriptPath) -> true when the current transcript size was written as the baseline.
function resetBaseline(sid, transcriptPath) {
  return writeBaseline(sid, transcriptPath, []);
}

// armOnce(sid, transcriptPath, names) -> true when the baseline and pendingOnce (+ names) were written at once.
function armOnce(sid, transcriptPath, names) {
  return writeBaseline(sid, transcriptPath, Array.isArray(names) ? names : []);
}

const renderAll = (list, sid) => list.map((p) => p.render(sid)).filter((t) => typeof t === "string" && t).join("\n");

// run(input, payloads) -> the additionalContext to emit, or null. payloads: [{name, once?, active(sid), render(sid)}].
function run(input, payloads) {
  if (!input || typeof input !== "object") return null;
  const sid = input.session_id;
  const transcriptPath = input.transcript_path;
  if (typeof sid !== "string" || !sid || typeof transcriptPath !== "string" || !transcriptPath) return null;
  if (!EVENTS.includes(input.hook_event_name)) return null;
  if (isSubagentCall(input)) return null;
  const active = payloads.filter((p) => p.active(sid));
  if (active.length === 0) return null;

  const size = fs.statSync(transcriptPath).size;
  const car = readSidecar(sid, SIDECAR) || {};
  const pending = pendingOf(car);
  const onceNames = new Set(payloads.filter((p) => p.once).map((p) => p.name));
  const keep = pending.filter((n) => !onceNames.has(n));
  const onceText = renderAll(active.filter((p) => p.once && pending.includes(p.name)), sid);
  const baseline = car.baselineBytes;
  const known = typeof baseline === "number" && Number.isFinite(baseline);
  const reset = input.hook_event_name === "UserPromptSubmit" || !known || size < baseline;
  const periodicText = !reset && size - baseline >= REINJECT_BYTES ? renderAll(active.filter((p) => !p.once), sid) : "";
  if (!reset && !periodicText && keep.length === pending.length) return null;
  if (!writeSidecar(sid, SIDECAR, sidecarOf(reset || periodicText ? size : baseline, keep))) return null;
  return [periodicText, onceText].filter(Boolean).join("\n") || null;
}

module.exports = { REINJECT_BYTES, SIDECAR, resetBaseline, armOnce, run };

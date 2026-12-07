"use strict";
// Periodic re-injection on transcript growth (#2731 R1, #3228 S7): shared by every payload the reinject
// hook carries. PostToolUse emits the active payloads once the transcript has grown by REINJECT_BYTES
// since the baseline; UserPromptSubmit and a shrunk or unknown baseline only reset it. SessionStart and
// PostCompact call resetBaseline after their own injection so the next PostToolUse does not repeat it.
// Baseline: <WORKFLOW_STATE_DIR>/<sid>.control/conv-lang-reinject.json (name kept from #2731).

const fs = require("fs");
const { readSidecar, writeSidecar } = require("./control-sidecar");
const { isSubagentCall } = require("./subagent-detect");

const REINJECT_BYTES = 128 * 1024;
const SIDECAR = "conv-lang-reinject.json";
const EVENTS = ["UserPromptSubmit", "PostToolUse"];

// resetBaseline(sid, transcriptPath) -> true when the current transcript size was written as the baseline.
function resetBaseline(sid, transcriptPath) {
  try {
    if (typeof sid !== "string" || !sid || typeof transcriptPath !== "string" || !transcriptPath) return false;
    return writeSidecar(sid, SIDECAR, { baselineBytes: fs.statSync(transcriptPath).size });
  } catch {
    return false;
  }
}

// run(input, payloads) -> the additionalContext to emit, or null. payloads: [{name, active(sid), render(sid)}].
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
  const baseline = (readSidecar(sid, SIDECAR) || {}).baselineBytes;
  const known = typeof baseline === "number" && Number.isFinite(baseline);
  if (input.hook_event_name === "UserPromptSubmit" || !known || size < baseline) {
    writeSidecar(sid, SIDECAR, { baselineBytes: size });
    return null;
  }
  if (size - baseline < REINJECT_BYTES) return null;
  const text = active.map((p) => p.render(sid)).filter((t) => typeof t === "string" && t).join("\n");
  if (!text) return null;
  if (!writeSidecar(sid, SIDECAR, { baselineBytes: size })) return null;
  return text;
}

module.exports = { REINJECT_BYTES, SIDECAR, resetBaseline, run };

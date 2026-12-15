"use strict";
// Directive delivery ledger (#3280): one record per main-session tool call (tool_use_id) decides whether the
// call is due for the CONV_LANG directive and whether a PostToolUse wrapper already prefixed it. The periodic
// re-injection is due every INTERVAL_CALLS calls, and on a correction (the turn's latest text block was
// English under CONV_LANG=japanese). Only a settle that resets the count emits a periodic record: a periodic
// decision taken under an older epoch emits nothing. A lock or write failure changes nothing.
// Sidecar: <WORKFLOW_STATE_DIR>/<sid>.control/conv-lang-reinject.json
//   {count, epoch, calls: [{id, due, periodic, epoch?, correction, prefixed, emitted}], judged?, pendingOnce?}
// Design: docs/architecture/claude-code/lang-directives.md.

const { updateSidecar } = require("./control-sidecar");
const { isSubagentCall } = require("./subagent-detect");
const { SESSION_ID_VALID_RE } = require("../workflow-state/state-io/core");

const SIDECAR = "conv-lang-reinject.json";
const INTERVAL_CALLS = 10;
const CALLS_KEPT = 32;
const LOCK_WAIT_MS = { reinject: 1000, wrapper: 500 };
const DETECT_BUDGET_MS = 150;

const validSid = (sid) => typeof sid === "string" && SESSION_ID_VALID_RE.test(sid);
const toolUseId = (input) => (typeof input.tool_use_id === "string" && input.tool_use_id ? input.tool_use_id : null);
const nat = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const pendingOf = (cur) => (Array.isArray(cur.pendingOnce) ? cur.pendingOnce.filter((n) => typeof n === "string" && n) : []);

// A legacy {baselineBytes} sidecar reads as count 0 / epoch 0; the next write drops baselineBytes.
function normalize(cur) {
  return {
    count: nat(cur.count),
    epoch: nat(cur.epoch),
    calls: Array.isArray(cur.calls) ? cur.calls.filter((c) => c && typeof c === "object" && typeof c.id === "string").map((c) => Object.assign({}, c)) : [],
    judged: typeof cur.judged === "string" ? cur.judged : undefined,
    pendingOnce: pendingOf(cur),
  };
}

const patchOf = (s) => ({ count: s.count, epoch: s.epoch, calls: s.calls, judged: s.judged,
  pendingOnce: s.pendingOnce.length ? s.pendingOnce : undefined, baselineBytes: undefined });

function reset(s) {
  s.count = 0;
  s.epoch += 1;
  s.calls = [];
  return s;
}

// The turn's latest main text block, judged once per block key; an undecidable read is not marked judged.
function detectCorrection(s, input, now, detect) {
  try {
    const D = require("./english-reply-detect");
    if (!D.appliesTo(require("./conv-lang").resolveConvLang())) return false;
    if (input.hook_event_name !== "PostToolUse" || isSubagentCall(input)) return false;
    if (typeof input.transcript_path !== "string" || !input.transcript_path) return false;
    const block = (detect || D.latestMainTextBlock)(input.transcript_path, now + DETECT_BUDGET_MS);
    if (!block || block.key === s.judged) return false;
    s.judged = block.key;
    return D.isEnglishReply(block.text);
  } catch (_e) {
    return false;
  }
}

// decide(cur, input, now, detect) -> {s, call}: the recorded decision of input's tool_use_id, or a new one
// that advances the count. The count is never reset here.
function decide(cur, input, now, detect) {
  const s = normalize(cur || {});
  const id = toolUseId(input);
  const found = s.calls.find((c) => c.id === id);
  if (found) return { s, call: found };
  s.count += 1;
  const periodic = s.count >= INTERVAL_CALLS;
  // A correction not yet emitted moves to this call: `judged` would otherwise lose it when its reinject
  // failed. It moves, not copies, so a slow earlier reinject cannot emit it a second time.
  const unsent = s.calls.filter((c) => c.correction && !c.emitted);
  for (const c of unsent) Object.assign(c, { correction: false, due: c.periodic });
  const fresh = detectCorrection(s, input, now, detect);
  const correction = fresh || unsent.length > 0;
  const call = { id, due: periodic || correction, periodic, correction, prefixed: false, emitted: false };
  if (periodic) call.epoch = s.epoch;
  s.calls.push(call);
  if (s.calls.length > CALLS_KEPT) s.calls = s.calls.slice(-CALLS_KEPT);
  return { s, call };
}

// settleReinject(input, {consume}) -> {call, emit, onceEmitted} | null. UserPromptSubmit resets the count;
// PostToolUse decides the call and, when it is due and not yet emitted, claims the emission. consume names
// the once payloads to drop from pendingOnce; onceEmitted lists only those this call removed.
function settleReinject(input, payloadState) {
  if (!input || typeof input !== "object" || !validSid(input.session_id)) return null;
  const consume = payloadState && Array.isArray(payloadState.consume) ? payloadState.consume : [];
  return updateSidecar(input.session_id, SIDECAR, (cur) => {
    let s = normalize(cur);
    let call = null;
    let emit = false;
    if (input.hook_event_name === "UserPromptSubmit") s = reset(s);
    else if (toolUseId(input)) ({ s, call } = decide(cur, input, Date.now()));
    if (call && !call.emitted && call.periodic && call.epoch !== s.epoch) {
      call.periodic = false;
      call.due = call.correction;
    }
    if (call && call.due && !call.emitted) {
      call.emitted = true;
      emit = true;
      if (call.periodic) { s.count = 0; s.epoch += 1; }
    }
    const onceEmitted = consume.filter((n) => s.pendingOnce.includes(n));
    s.pendingOnce = s.pendingOnce.filter((n) => !onceEmitted.includes(n));
    return { patch: patchOf(s), result: { call, emit, onceEmitted } };
  }, { lockWaitMs: LOCK_WAIT_MS.reinject });
}

// claimPrefix(input) -> true (prefix now), false (due, or already prefixed), null (no record possible).
function claimPrefix(input) {
  if (!input || typeof input !== "object" || !validSid(input.session_id) || !toolUseId(input)) return null;
  if (input.hook_event_name !== "PostToolUse" || isSubagentCall(input)) return null;
  const r = updateSidecar(input.session_id, SIDECAR, (cur) => {
    const { s, call } = decide(cur, input, Date.now());
    const prefix = !call.due && !call.prefixed;
    if (prefix) call.prefixed = true;
    return { patch: patchOf(s), result: { prefix } };
  }, { lockWaitMs: LOCK_WAIT_MS.wrapper });
  return r ? r.prefix : null;
}

function resetWith(sid, names) {
  if (!validSid(sid)) return false;
  return updateSidecar(sid, SIDECAR, (cur) => {
    const s = reset(normalize(cur));
    for (const n of names) if (typeof n === "string" && n && !s.pendingOnce.includes(n)) s.pendingOnce.push(n);
    return { patch: patchOf(s), result: true };
  }, { lockWaitMs: LOCK_WAIT_MS.reinject }) === true;
}

// resetCount(sid) / armOnce(sid, names) -> true when written: count 0, epoch + 1, calls cleared; pendingOnce
// (plus names) and judged are kept.
const resetCount = (sid) => resetWith(sid, []);
const armOnce = (sid, names) => resetWith(sid, Array.isArray(names) ? names : []);

module.exports = { SIDECAR, INTERVAL_CALLS, CALLS_KEPT, LOCK_WAIT_MS, pendingOf, decide, settleReinject, claimPrefix, resetCount, armOnce };

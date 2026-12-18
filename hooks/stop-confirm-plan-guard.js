#!/usr/bin/env node
// Stop hook: structurally enforce the confirm-plan protocol. Dispatch only (#2936): the judgment of a
// plan presentation turn is hooks/lib/presentation-turn.js (block reasons ranked in
// hooks/lib/presentation-turn/block-reasons.js); how a turn that is not blocked ends — receipts, the
// undecidable record (#2771), the notice and the one continue (#2729) — is
// hooks/stop-confirm-plan-guard/settle.js; the time budget, which runs from the process start, is
// hooks/stop-confirm-plan-guard/deadline.js. The tail is read within that budget
// (hooks/lib/transcript-reader.js readTurnTail); a tail the budget cuts short is undecidable.
// Reason prefixes and the marker contract: docs/architecture/claude-code/settings.md.
"use strict";

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");
const { stopDeadlineAt, tailReadUntil } = require("./stop-confirm-plan-guard/deadline");
const S = require("./stop-confirm-plan-guard/settle");

// readTail(input, deadline) -> {kind: "ok"|"undecidable", tail} | {kind: "none", tail?}: "none" is a
// tail the hook cannot read or whose last assistant entry is malformed, so no receipt is inferred
// from it. The reader is looked up at call time, so a test may wrap its export.
function readTail(input, deadline) {
  try {
    const tail = require("./lib/transcript-reader").readTurnTail({ input, deadlineAt: tailReadUntil(deadline) });
    const content = tail.lastAssistantEntry && tail.lastAssistantEntry.message && tail.lastAssistantEntry.message.content;
    if (tail.lastAssistantEntry && !Array.isArray(content)) return { kind: "none", tail };
    return { kind: tail.undecidable ? "undecidable" : "ok", tail };
  } catch (_) {
    return { kind: "none" };
  }
}

function main() {
  const deadline = stopDeadlineAt();
  const r = readHookInput();
  if (r.kind !== "ok") {
    try {
      fs.writeSync(2, readFailOpenDiagnostic("stop-confirm-plan-guard", r, "confirm-plan check skipped") + "\n");
    } catch (_) {}
    process.exit(0);
  }
  const input = r.input;
  const active = input.stop_hook_active === true;

  const { resolveSessionId } = require("./workflow-state");
  const sid = resolveSessionId({ sessionIdFromInput: input.session_id, transcriptPath: input.transcript_path });
  if (!sid) process.exit(0);

  const TM = require("./lib/turn-marker");
  let markers = [];
  try { markers = TM.peekTurnMarkers(sid); } catch (_) { /* judged as a turn that wrote no plan */ }
  // b1 (#2935): a presentation of an earlier prompt turn whose Stop was cut short becomes its receipt
  // now; its stale markers then no longer stand for an unpresented plan.
  let probes = null;
  try { probes = require("./lib/presentation-turn").probesFor(deadline, { sid }); } catch (_) { /* built again below */ }
  const recovered = recoverEarlier(sid, input, deadline, probes);
  if (recovered.length > 0) markers = markers.filter((m) => !recovered.includes(m && m.suffix));
  const { kind, tail } = readTail(input, deadline);
  if (kind !== "ok") {
    let settled;
    try {
      settled = kind === "undecidable"
        ? S.recordUndecidable({ sid, input, tail, markers, deadline, active })
        : { unrecorded: S.mayHavePresented(sid, markers, input), written: [] };
    } catch (_) {
      settled = { unrecorded: S.mayHavePresented(sid, markers, input), written: [] };
    }
    S.settleStop(sid, active, settled, TM, kind === "undecidable" ? { input, tail } : null, deadline);
  }

  let verdict;
  try {
    const PT = require("./lib/presentation-turn");
    verdict = PT.judgePresentationTurn(Object.assign({ sid, markers, tail }, probes || PT.probesFor(deadline, { sid })));
  } catch (_) {
    // An exception says only that the turn could not be judged: earlier receipts stay.
    S.settleStop(sid, active, { unrecorded: S.mayHavePresented(sid, markers, input), written: [] }, TM, null, deadline);
  }

  if (verdict.block) {
    // No later recovery forms a receipt from the text blocked here (record-to-receipt markBlocked).
    try {
      require("./lib/record-to-receipt").markBlocked(sid, tail.lastTextBlock, tail.lastTextEntry && tail.lastTextEntry.timestamp);
    } catch (_) { /* the transcript check and the re-judgment still reject it */ }
    if (active) {
      S.recordUnblocked(sid, verdict.block);
      process.exit(0);
    }
    TM.readAndDeleteTurnMarkers(sid);
    S.emitBlock(verdict.block.reason);
  }
  // A block leaves every receipt as it is; only a turn let through records its presentations.
  const anchorTs = tail && tail.lastTextEntry ? tail.lastTextEntry.timestamp : undefined;
  const plans = S.recordReceipts(sid, verdict.presented, verdict.anchorUuid, { anchorTs });
  const pr = textOnlyTail(tail)
    ? S.recordPr({ sid, text: tail.lastTextBlock, anchorUuid: tail.lastTextEntry.uuid, anchorTs })
    : { written: [], failed: [] };
  S.settleStop(sid, active, { unrecorded: [...plans.failed, ...pr.failed], written: [...plans.written, ...pr.written] }, TM, null, deadline);
}

// textOnlyTail(tail) -> the turn closes on a text-only last assistant entry, the only shape whose
// last text block can present a line.
function textOnlyTail(tail) {
  const e = tail && tail.lastTextEntry;
  const c = e && e === tail.lastAssistantEntry && e.message && e.message.content;
  return Array.isArray(c) && !c.some((it) => it && it.type === "tool_use") && typeof tail.lastTextBlock === "string";
}

// recoverEarlier(sid, input, deadline, probes) -> the members whose earlier-turn record became a
// receipt; the probes are shared with this Stop's own judgment.
function recoverEarlier(sid, input, deadline, probes) {
  try {
    const turn = require("./lib/prompt-turn-id").readPromptTurn(sid);
    return require("./lib/record-to-receipt").recoverPending({
      sid, transcriptPath: input.transcript_path, deadline: tailReadUntil(deadline), excludeTurnId: turn ? turn.turnId : null,
      probes: probes || undefined, background: true,
    });
  } catch (_) {
    return [];
  }
}

if (require.main === module) main();

module.exports = { recordUndecidable: S.recordUndecidable };

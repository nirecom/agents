"use strict";
// hooks/confirm-checkpoint/receipt-recovery.js — the late backstop for a presentation whose Stop hook
// was cut short before it formed the receipt (#2936, #2935 b1). At the CONFIRM / USER_VERIFIED echo
// it converts the member's unspent presentation record, found in the transcript, into its receipt
// (hooks/lib/record-to-receipt.js recoverPending), the same conversion the next Stop runs, and a turn
// the Stop blocked or would block is not converted. Fail-closed: anything it cannot complete leaves
// written false, so the caller denies no-receipt as before.

const { createDeadline } = require("../lib/hook-deadline");

// confirm-checkpoint's PreToolUse timeout in settings.json (seconds x 1000); a test keeps the two equal.
const CONFIRM_HOOK_TIMEOUT_MS = 15000;
const RECOVERY_MIN_MS = 2000;

const no = (why) => ({ written: false, why });

function noteRecovered(sid, step) {
  try {
    require("../lib/supervisor-state-writer").appendFinding(sid, {
      categories: ["workflow"], severity: "notice", reporter: "confirm-checkpoint",
      detail: `confirm-checkpoint: receipt for ${step} recovered from its presentation record (stop-confirm-plan-guard left none; it may have timed out)`,
    });
  } catch (_) { /* the finding is advisory */ }
}

function recover({ sid, step, member, input, deadlineAt, gate }) {
  const deadline = Number.isFinite(deadlineAt) ? deadlineAt : createDeadline({ hookTimeoutMs: CONFIRM_HOOK_TIMEOUT_MS }).deadlineAt;
  if (deadline - Date.now() < RECOVERY_MIN_MS) return no("deadline");
  const tp = input && typeof input.transcript_path === "string" ? input.transcript_path : "";
  if (!sid || !step || !member || !tp) return no("input");
  // The gate this hook already read is not probed again by the re-judgment.
  const seedGates = typeof gate === "string" ? { [step]: gate } : undefined;
  const probes = require("../lib/presentation-turn").probesFor(deadline, { sid, seedGates });
  const recovered = require("../lib/record-to-receipt").recoverPending({ sid, transcriptPath: tp, deadline, members: [member], probes });
  if (!recovered.includes(member)) return no("not-presented");
  spendKilledTurnMarkers(sid, tp, deadline);
  noteRecovered(sid, step);
  return { written: true, why: "recovered" };
}

// The markers the killed Stop left (created before this echo turn opened) are spent with the
// recovery, as the Stop-side recovery drops them; left behind they block a later turn's Stop.
function spendKilledTurnMarkers(sid, transcriptPath, deadlineAt) {
  try {
    const TR = require("../lib/transcript-reader");
    const tail = TR.readTurnTail({ input: { transcript_path: transcriptPath }, deadlineAt });
    const opener = tail.entries.filter(TR.isRealUserPrompt).pop();
    if (opener && opener.timestamp) require("../lib/turn-marker").consumeTurnMarkersBefore(sid, opener.timestamp);
  } catch (_) { /* a marker left behind only costs one more presentation */ }
}

// recoverReceipt({sid, step, member|artifact, input, deadlineAt}) -> {written, why}; never throws.
// artifact (the plan artifact name) is the member of a plan step.
function recoverReceipt(args) {
  try {
    const a = args || {};
    return recover(Object.assign({}, a, { member: a.member || a.artifact }));
  } catch (e) {
    return no(`threw: ${e && e.message ? e.message : String(e)}`);
  }
}

module.exports = { CONFIRM_HOOK_TIMEOUT_MS, RECOVERY_MIN_MS, recoverReceipt };

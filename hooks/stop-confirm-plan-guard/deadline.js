"use strict";
// hooks/stop-confirm-plan-guard/deadline.js — the Stop guard's time budget (#2936). It runs from the
// process start (hooks/lib/hook-deadline.js), so node start-up counts against the Stop timeout.

const { createDeadline } = require("../lib/hook-deadline");

// The guard's Stop timeout in settings.json (seconds x 1000); a test keeps the two equal.
const STOP_HOOK_TIMEOUT_MS = 5000;
// Kept back for the checks after the pending judgment, and for the output after every check.
const AFTER_JUDGMENT_MS = 2000;
const OUTPUT_MS = 500;
const TAIL_READ_MS = 500;

// stopBudget({env}) -> {judgeUntil, workUntil}, epoch ms; STOP_CONFIRM_CONTINUE_T0_OFFSET_MS lets a
// test move the start back.
function stopBudget({ env = process.env } = {}) {
  // A spawn timeout derived from it must be an integer.
  const end = Math.floor(createDeadline({ hookTimeoutMs: STOP_HOOK_TIMEOUT_MS }).deadlineAt) - (Number(env.STOP_CONFIRM_CONTINUE_T0_OFFSET_MS) || 0);
  return { judgeUntil: end - AFTER_JUDGMENT_MS, workUntil: end - OUTPUT_MS };
}

const tailReadUntil = (workUntil) => Math.min(Date.now() + TAIL_READ_MS, workUntil);

module.exports = { STOP_HOOK_TIMEOUT_MS, stopBudget, tailReadUntil };

"use strict";
// The time budget of one UserPromptSubmit hook run (#3152). HOOK_TIMEOUT_MS equals the settings.json timeout of
// user-prompt-submit-issue-title.js; every stage limit of the PM writer derives from it, so the sum always fits.
//   createHookBudget({startedAt?, now?}) -> {hookDeadlineAt, checkDeadline({write?}), inboxMs(), left()};
//   createUnlimitedBudget() -> the same shape with no limit (direct calls, tests, CLI).
//   checkDeadline() is the /pm-add and /pm-init overlap check's end, PM_ADD_CHECK_MS after the start (#3205 kept the
//   value the retired pm field write stage left it); checkDeadline({write:false}) runs to the inbox stage.
// The PM lock wait (pm-lock.js PM_LOCK_WAIT_MS) and the origin limit (forge-kind.js ORIGIN_TIMEOUT_MS) are owned
// by their modules and only capped here through left().

const HOOK_TIMEOUT_MS = 10000;
const SAFETY_MARGIN_MS = 1000;
const INBOX_MS = 1200;
const PM_ADD_CHECK_MS = 5100;
const CHECK_MIN_MS = 2200;
const GH_MIN_CALL_MS = 400;

function createHookBudget(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : Date.now;
  const startedAt = Number.isFinite(o.startedAt) ? o.startedAt : Math.round(performance.timeOrigin);
  const hd = startedAt + HOOK_TIMEOUT_MS - SAFETY_MARGIN_MS;
  const inboxEnd = hd - INBOX_MS;
  return {
    hookDeadlineAt: hd,
    limited: true,
    checkDeadline: ({ write = true } = {}) => (write ? Math.min(startedAt + PM_ADD_CHECK_MS, inboxEnd) : inboxEnd),
    inboxMs: () => Math.min(INBOX_MS, Math.max(0, hd - now())),
    left: () => Math.max(0, hd - now()),
  };
}

function createUnlimitedBudget() {
  return {
    hookDeadlineAt: Infinity,
    limited: false,
    checkDeadline: () => Infinity,
    inboxMs: () => INBOX_MS,
    left: () => Infinity,
  };
}

const budgetOf = (deps) => (deps && deps.budget) || createUnlimitedBudget();

module.exports = {
  HOOK_TIMEOUT_MS, SAFETY_MARGIN_MS, INBOX_MS, PM_ADD_CHECK_MS, CHECK_MIN_MS, GH_MIN_CALL_MS,
  createHookBudget, createUnlimitedBudget, budgetOf,
};

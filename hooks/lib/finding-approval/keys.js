"use strict";
// hooks/lib/finding-approval/keys.js — finding keys and the constants of the filing-approval dialogs.

const crypto = require("crypto");

const APPROVAL_DIALOG_IDS = Object.freeze([
  "issue-create.confirm-gate",
  "notes-promotion.final-list",
  "mid-workflow-findings.blocking-file",
]);
const [CONFIRM_GATE_ID, FINAL_LIST_ID, BLOCKING_FILE_ID] = APPROVAL_DIALOG_IDS;
const KEY_RE = /^[0-9a-f]{8}$/;
const BUNDLE_MAX_KEYS = 4;
const APPROVAL_LABEL_MAX_CHARS = 80;
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 60 * 1000;

const sha8 = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex").slice(0, 8);

// findingKey(section, body): the key of a notes entry (body without markers; line numbers move).
const findingKey = (section, body) => sha8(`${section}\n${body}`);

// titleKey(title): the key of the title the user is shown.
const titleKey = (title) => sha8(title);

const isApprovalDialog = (dialogId) => APPROVAL_DIALOG_IDS.includes(dialogId);

function sameKeySet(a, b) {
  const x = new Set(a);
  const y = new Set(b);
  return x.size > 0 && x.size === y.size && [...x].every((k) => y.has(k));
}

function alive(at, nowMs) {
  const ms = Date.parse(at);
  return Number.isFinite(ms) && nowMs - ms <= MAX_AGE_MS && ms - nowMs <= FUTURE_TOLERANCE_MS;
}

module.exports = {
  APPROVAL_DIALOG_IDS, CONFIRM_GATE_ID, FINAL_LIST_ID, BLOCKING_FILE_ID, KEY_RE, BUNDLE_MAX_KEYS, APPROVAL_LABEL_MAX_CHARS,
  findingKey, titleKey, isApprovalDialog, sameKeySet, alive,
};

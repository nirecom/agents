"use strict";
// hooks/lib/presentation-receipt.js — the presentation receipt (#2729): the Stop hook
// (stop-confirm-plan-guard.js) writes one per plan step only for a turn it let through that closed
// on the step's plan-link line; confirm-checkpoint.js passes a CONFIRM echo only when the receipt
// still matches today's path, link and content, and consumes it. The receipt, not the transcript
// shape, is what proves the user was shown the plan being approved.
// Receipts are keyed by the workflow step (#2820); approvalArtifactPath alone takes the plan
// artifact name. A caller holding an artifact name converts it with stepForSuffix first.

// #2935 S5: the receipt is formed from a presentation record (hooks/lib/presentation-record.js) and
// carries its recordId and identity; the keys are the steps of the member table
// (hooks/lib/presentation-members.js), user_verification included. Shape and match: ./presentation-receipt/match.js.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { getSessionStateDir } = require("../workflow-state");
const { PLAN_STEP_TABLE } = require("../workflow-state/plan-step-table");
const { controlPath } = require("../workflow-state/state-io/control-dir");
const M = require("./presentation-receipt/match");

const SID_RE = /^[A-Za-z0-9_-]+$/;
const PLAN_STEPS = Object.freeze(Object.keys(PLAN_STEP_TABLE));
const RECEIPT_STEPS = Object.freeze(PLAN_STEPS.concat(["user_verification"]));
const validSid = (sid) => typeof sid === "string" && SID_RE.test(sid);
const validKey = (sid, step) => validSid(sid) && RECEIPT_STEPS.includes(step);
const isPlanStep = (step) => PLAN_STEPS.includes(step);
const { samePath, matchReceipt } = M;

// approvalArtifactPath(sid, artifact) -> <plans>/<first_session_id>-<artifact>.md, the file the
// approval binds (#2748); null for an unusable sid or plan artifact name.
function approvalArtifactPath(sid, artifact) {
  try {
    return require("../workflow-state/plan-artifact-owner").resolvePlanArtifactOwner(sid, artifact).path;
  } catch (_) {
    return null;
  }
}

// linkKey(linkResult) -> the URL when one exists, else the local path, else null.
function linkKey(link) {
  if (!link || typeof link !== "object") return null;
  if (typeof link.url === "string" && link.url) return link.url;
  if (typeof link.path === "string" && link.path) return link.path;
  return null;
}

function receiptPath(sid, step) {
  return path.join(getSessionStateDir(sid), `${sid}.confirm-plan-receipt-${step}.json`);
}

// --- BEGIN temporary: workflow stage -> workflow step migration added 2026-11-02 ---
// deletion-condition: remove once 30 days (the control dir lifetime) have passed since merge and no --stage caller remains in this repo or the global instructions
// A receipt or log line written before #2820 is keyed by the plan artifact name; only
// clarify_intent (old "intent") is spelled differently.
const STAGE_TO_STEP = () => require("./temporary-migrations/stage-to-step");

// legacyReceiptFile(sid, step) -> the pre-#2820 receipt path when it differs from receiptPath, else null.
function legacyReceiptFile(sid, step) {
  try {
    const p = STAGE_TO_STEP().legacyReceiptPath(sid, step);
    return typeof p === "string" && p && p !== receiptPath(sid, step) ? p : null;
  } catch (_) {
    return null;
  }
}

// receiptFileToRead(sid, step) -> the step-named receipt when present (it wins over a legacy one),
// else the legacy one when present, else null.
function receiptFileToRead(sid, step) {
  const file = receiptPath(sid, step);
  if (fs.existsSync(file)) return file;
  const legacy = legacyReceiptFile(sid, step);
  return legacy && fs.existsSync(legacy) ? legacy : null;
}

// unlinkLegacyReceipt(sid, step) -> true when a legacy receipt was removed; never throws.
function unlinkLegacyReceipt(sid, step) {
  const legacy = legacyReceiptFile(sid, step);
  if (!legacy) return false;
  try { fs.unlinkSync(legacy); return true; } catch (_) { return false; }
}

function normalizeLogLine(l) {
  try { return STAGE_TO_STEP().normalizeReceiptLogLine(l); } catch (_) { return l; }
}
// --- END temporary: workflow stage -> workflow step migration ---

const RECEIPT_LOG_NAME = "presentation-receipt-log.jsonl";

// appendReceiptLog(sid, event, step): one {event, step, path, at} line (#2804); never throws.
function appendReceiptLog(sid, event, step) {
  try {
    const line = { event, step, path: receiptPath(sid, step), at: new Date().toISOString() };
    fs.appendFileSync(controlPath(sid, RECEIPT_LOG_NAME, { forWrite: true }), `${JSON.stringify(line)}\n`, "utf8");
  } catch (_) { /* the log is diagnostic only */ }
}

// readReceiptLog(sid) -> the parsed log lines keyed by step, [] when absent or unreadable; never throws.
function readReceiptLog(sid) {
  try {
    const raw = fs.readFileSync(controlPath(sid, RECEIPT_LOG_NAME), "utf8");
    return raw.split("\n").filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
      .filter(Boolean).map(normalizeLogLine);
  } catch (_) {
    return [];
  }
}

// writeBody(file, body, verify) -> true when renamed into place; verify() runs just before the rename.
function writeBody(file, body, verify) {
  const tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(body), "utf8");
    if (verify && !verify()) {
      fs.unlinkSync(tmp);
      return false;
    }
    fs.renameSync(tmp, file);
    return true;
  } catch (_) {
    try { fs.unlinkSync(tmp); } catch (_e) { /* tmp never written */ }
    return false;
  }
}

const isContinued = (receipt) => !!receipt && typeof receipt.continuedAt === "string" && receipt.continuedAt !== "";

// owesContinue(sid, member) -> true when the member's receipt still owes its one continue (b3):
// formed, awaiting its sentinel, not continued. Never throws.
function owesContinue(sid, member) {
  try {
    const step = require("./presentation-members").stepForMember(member);
    const r = step ? readReceipt(sid, step) : null;
    return Boolean(r && r.ok && r.receipt.awaitsSentinel === true && !isContinued(r.receipt));
  } catch (_) {
    return false;
  }
}

// writeReceipt(sid, step, {recordId, identity, absPath?, link, anchorUuid, awaitsSentinel}) -> true when
// written. A plan step needs absPath; the user_verification receipt has none. continuedAt belongs to
// the presentation record (one prompt turn): a receipt formed again from the same recordId keeps it,
// so one prompt turn continues once; a receipt of a new record never inherits it (#2935 b2).
function writeReceipt(sid, step, fields) {
  const f = fields || {};
  if (!validKey(sid, step)) return false;
  const plan = isPlanStep(step);
  const absPath = plan ? f.absPath : null;
  if (plan && (typeof absPath !== "string" || !absPath)) return false;
  if (typeof f.recordId !== "string" || !f.recordId || !M.identityValue(f.identity)) return false;
  if (!M.validLink(f.link, absPath)) return false;
  const body = {
    recordId: f.recordId, identity: Object.assign({}, f.identity), link: { kind: f.link.kind, value: f.link.value },
    anchorUuid: typeof f.anchorUuid === "string" ? f.anchorUuid : "", writtenAt: new Date().toISOString(),
    awaitsSentinel: f.awaitsSentinel === true,
  };
  if (plan) body.absPath = absPath;
  const prev = readReceipt(sid, step);
  if (prev.ok && prev.receipt.recordId === f.recordId && isContinued(prev.receipt)) body.continuedAt = prev.receipt.continuedAt;
  if (!writeBody(receiptPath(sid, step), body)) return false;
  // --- BEGIN temporary: workflow stage -> workflow step migration added 2026-11-02 ---
  // deletion-condition: remove with the legacy receipt name block above once 30 days have passed since merge
  unlinkLegacyReceipt(sid, step); // the two names never coexist, so one receipt is spent once
  // --- END temporary: workflow stage -> workflow step migration ---
  appendReceiptLog(sid, "write", step);
  return true;
}

const sameReceipt = (a, b) => a.recordId === b.recordId && a.writtenAt === b.writtenAt && a.anchorUuid === b.anchorUuid;

// markContinued(sid, step) -> true when the receipt now carries continuedAt; false when it is absent,
// unreadable, consumed or replaced before the rename, or the write fails. Never throws.
function markContinued(sid, step) {
  try {
    const before = readReceipt(sid, step);
    if (!before.ok) return false;
    const body = Object.assign({}, before.receipt, { continuedAt: new Date().toISOString() });
    const verify = () => {
      const now = readReceipt(sid, step);
      return now.ok && sameReceipt(now.receipt, before.receipt);
    };
    const written = writeBody(receiptPath(sid, step), body, verify);
    // --- BEGIN temporary: workflow stage -> workflow step migration added 2026-11-02 ---
    // deletion-condition: remove with the legacy receipt name block above once 30 days have passed since merge
    if (written) unlinkLegacyReceipt(sid, step);
    // --- END temporary: workflow stage -> workflow step migration ---
    return written;
  } catch (_) {
    return false;
  }
}

// A parsed receipt of the schema before #2935: it binds no presentation record.
const legacyShape = (r) => !!r && typeof r === "object" && !Array.isArray(r) &&
  (typeof r.recordId !== "string" || !r.recordId || !r.identity || typeof r.identity !== "object");

// readReceipt(sid, step) -> {ok:true, receipt} | {ok:false, reason:"absent"|"unreadable"}. A receipt
// of the schema before #2935 (no recordId or identity) reads as absent: it is no receipt (R1).
function readReceipt(sid, step) {
  if (!validKey(sid, step)) return { ok: false, reason: "absent" };
  const file = receiptFileToRead(sid, step);
  if (!file) return { ok: false, reason: "absent" };
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { return { ok: false, reason: "unreadable" }; }
  if (legacyShape(receipt)) return { ok: false, reason: "absent" };
  return M.wellFormed(receipt, isPlanStep(step)) ? { ok: true, receipt } : { ok: false, reason: "unreadable" };
}

// discardReceipt(sid, step): both the consumption on pass and the invalidation; never throws.
function discardReceipt(sid, step) {
  if (!validKey(sid, step)) return;
  try { fs.unlinkSync(receiptPath(sid, step)); } catch (_) { /* absent: nothing to discard */ }
  unlinkLegacyReceipt(sid, step);
}

// consumeReceipt(sid, step) -> true only for the one caller whose unlink removed the receipt, so two
// concurrent CONFIRM calls cannot both spend it. No receipt of the step outlives the consume.
function consumeReceipt(sid, step) {
  if (!validKey(sid, step)) return false;
  let removed = false;
  try { fs.unlinkSync(receiptPath(sid, step)); removed = true; } catch (_) { /* absent: try the legacy name */ }
  // --- BEGIN temporary: workflow stage -> workflow step migration added 2026-11-02 ---
  // deletion-condition: remove with the legacy receipt name block above once 30 days have passed since merge
  // The legacy receipt is a cleanup, not a second spend: only the file readReceipt would read counts.
  const legacyRemoved = unlinkLegacyReceipt(sid, step);
  if (!removed && legacyRemoved) removed = true;
  // --- END temporary: workflow stage -> workflow step migration ---
  if (!removed) return false;
  appendReceiptLog(sid, "consume", step);
  return true;
}

module.exports = {
  RECEIPT_STEPS, PLAN_STEPS, approvalArtifactPath, linkKey, samePath,
  receiptPath, writeReceipt, readReceipt, discardReceipt, consumeReceipt, matchReceipt, readReceiptLog,
  isContinued, markContinued, owesContinue,
};

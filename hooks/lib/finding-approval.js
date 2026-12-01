// hooks/lib/finding-approval.js
// SSOT for the finding-filing approval record (#2019): `<state dir>/<sid>.finding-filing-approval`,
// JSON {version:1, session_id, pending:[], records:[]}. Only hooks write it (protected marker);
// bin/finding-filing-gate consumes one approval per filing. Write disciplines:
//  - writer 1 (UserPromptSubmit) resets the whole file: tmp + rename, or unlink.
//  - every read-modify-write (writer 2's pending / answer, consumeApproval's write-back) first claims
//    the exact bytes it read with consumeExactFile, then recreates the file with exclusive create (wx).
//    A writer that lost the claim, or hit EEXIST, never overwrites: hooks retry from a fresh read,
//    the consumer drops its remainder (fail-closed: the dropped approval reads as "no approval").
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { consumeExactFile } = require("./consume-exact-file");
const { promptInvokesSkill } = require("./prompt-invokes-skill");

const FINDING_APPROVAL_MARKER_KIND = "finding-filing-approval";
const APPROVAL_DIALOG_IDS = Object.freeze([
  "issue-create.confirm-gate",
  "notes-promotion.final-list",
  "mid-workflow-findings.blocking-file",
]);
const FINDING_APPROVAL_SKILL = "issue-create";
const APPROVAL_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const APPROVAL_FUTURE_TOLERANCE_MS = 60 * 1000;
const KEY_RE = /^[0-9a-f]{8}$/;
const LABEL_TAG_RE = /\[k:([0-9a-f]{8})\]|\[kb:([0-9a-f]{8}(?:\+[0-9a-f]{8})*)\]/g;
const LABEL_SPLIT_RE = /(?<=\[(?:k:[0-9a-f]{8}|kb:[0-9a-f]{8}(?:\+[0-9a-f]{8})*)\])\s*,\s*/;
const BUNDLE_DIALOG_IDS = Object.freeze(["notes-promotion.final-list"]);
const BUNDLE_MAX_KEYS = 4;
const APPROVAL_LABEL_MAX_CHARS = 80;
const MUTATE_ATTEMPTS = 5;

const sha8 = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex").slice(0, 8);

// findingKey(section, body): the key of a notes entry (body without markers; line numbers move).
function findingKey(section, body) {
  return sha8(`${section}\n${body}`);
}

// titleKey(title): the key of a direct proposal that never went through a list.
function titleKey(title) {
  return sha8(title);
}

function isApprovalDialog(dialogId) {
  return APPROVAL_DIALOG_IDS.includes(dialogId);
}

function approvalPathFor(sid) {
  const { getSessionStateDir } = require("../workflow-state/state-io/state-root");
  return path.join(getSessionStateDir(sid), `${sid}.${FINDING_APPROVAL_MARKER_KIND}`);
}

function promptInvokesFilingSkill(prompt) {
  return promptInvokesSkill(prompt, FINDING_APPROVAL_SKILL);
}

function emptyFile(sid) {
  return { version: 1, session_id: sid, pending: [], records: [] };
}

function parseApproval(raw, sid) {
  let j;
  try { j = JSON.parse(raw); } catch (_e) { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j) || j.version !== 1 || j.session_id !== sid) return null;
  return {
    version: 1,
    session_id: sid,
    pending: Array.isArray(j.pending) ? j.pending : [],
    records: Array.isArray(j.records) ? j.records : [],
  };
}

function readRaw(file) {
  try { return fs.readFileSync(file, "utf8"); } catch (e) {
    if (e && e.code === "ENOENT") return null;
    throw e;
  }
}

// writer 1: replace the file with one typed-command record (tmp + rename).
function writeTypedCommand(sid, nowMs) {
  const file = approvalPathFor(sid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = emptyFile(sid);
  body.records.push({ type: "typed-command", at: new Date(typeof nowMs === "number" ? nowMs : Date.now()).toISOString() });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function removeApprovalFile(sid) {
  try { fs.unlinkSync(approvalPathFor(sid)); } catch (_e) { /* absent is the goal */ }
}

// mutateApproval(sid, fn, { create }): claim → fn(state) → recreate with wx. fn returns the new
// state, or null to leave the file as it is. Returns fn's last result, or null when nothing was written.
function mutateApproval(sid, fn, opts) {
  const file = approvalPathFor(sid);
  for (let i = 0; i < MUTATE_ATTEMPTS; i++) {
    const raw = readRaw(file);
    if (raw === null && !(opts && opts.create)) return null;
    const state = raw === null ? emptyFile(sid) : parseApproval(raw, sid);
    if (!state) return null;
    const next = fn(state);
    if (!next) return null;
    if (raw !== null && consumeExactFile(file, raw) !== "consumed") continue;
    if (raw === null) fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      fs.writeFileSync(file, JSON.stringify(next), { flag: "wx", mode: 0o600 });
      return next;
    } catch (e) {
      if (!e || e.code !== "EEXIST") throw e;
    }
  }
  return null;
}

// writer 2, first half (PreToolUse): one pending entry per approval dialog call.
function addPending(sid, entry) {
  return mutateApproval(sid, (s) => {
    s.pending = s.pending.filter((p) => p && p.tool_use_id !== entry.tool_use_id).concat([entry]);
    return s;
  }, { create: true });
}

// writer 2, second half (PostToolUse): take the pending entry out; append `record` when
// decide(pending) returns one. Returns the taken pending entry, or null.
function takePendingAndRecord(sid, toolUseId, decide) {
  let taken = null;
  mutateApproval(sid, (s) => {
    const p = s.pending.find((x) => x && x.tool_use_id === toolUseId);
    if (!p) return null;
    taken = p;
    s.pending = s.pending.filter((x) => x !== p);
    const rec = decide(p);
    if (rec) s.records.push(rec);
    return s;
  });
  return taken;
}

// bundleTag(keys): the `[kb:a+b...]` tag of 2..BUNDLE_MAX_KEYS distinct keys; throws otherwise.
function bundleTag(keys) {
  if (!Array.isArray(keys) || keys.length < 2 || keys.length > BUNDLE_MAX_KEYS) throw new Error("bundleTag: 2..BUNDLE_MAX_KEYS keys required");
  if (!keys.every((k) => typeof k === "string" && KEY_RE.test(k))) throw new Error("bundleTag: every key must be 8 lowercase hex");
  if (new Set(keys).size !== keys.length) throw new Error("bundleTag: duplicate key");
  return `[kb:${keys.join("+")}]`;
}

// neutralizeTags(text): untrusted text with every `[k:` / `[kb:` opener turned into `(`, so quoted
// notes text can never carry an approval tag into a label.
function neutralizeTags(text) {
  return String(text).replace(/\[(?=kb?:)/g, "(");
}

function bundleKeys(body) {
  const keys = body.split("+");
  if (keys.length < 2 || keys.length > BUNDLE_MAX_KEYS || new Set(keys).size !== keys.length) return [];
  return keys;
}

// labelKeys(value, dialogId): the keys of the chosen labels. A label counts only when it holds
// exactly one `[k:]`/`[kb:]` tag; `[kb:]` yields keys only on a BUNDLE_DIALOG_IDS dialog.
// Values may be a string, an array, or a comma-joined string.
function labelKeys(value, dialogId) {
  const labels = [];
  const push = (v) => {
    if (typeof v !== "string") return;
    for (const part of v.split(LABEL_SPLIT_RE)) labels.push(part);
  };
  if (Array.isArray(value)) value.forEach(push); else push(value);
  const bundleOk = BUNDLE_DIALOG_IDS.includes(dialogId);
  const keys = [];
  for (const label of labels) {
    const tags = Array.from(label.matchAll(LABEL_TAG_RE));
    if (tags.length !== 1) continue;
    const [, single, bundle] = tags[0];
    const found = single ? [single] : (bundleOk ? bundleKeys(bundle) : []);
    for (const k of found) if (!keys.includes(k)) keys.push(k);
  }
  return keys;
}

function recordAlive(rec, nowMs) {
  if (!rec || typeof rec !== "object") return false;
  const at = typeof rec.at === "number" ? rec.at : Date.parse(rec.at);
  if (!Number.isFinite(at)) return false;
  return nowMs - at <= APPROVAL_MAX_AGE_MS && at - nowMs <= APPROVAL_FUTURE_TOLERANCE_MS;
}

function matchRecord(records, key, nowMs) {
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!recordAlive(r, nowMs)) continue;
    if (r.type === "typed-command") return i;
    if (r.type === "askuser-answer" && Array.isArray(r.keys) && r.keys.includes(key)) return i;
  }
  return -1;
}

// takeKeys(records, keys, now): consume every key on a copy of records; one live typed-command
// record covers every key of this one filing. Returns { records, missing, type }.
function takeKeys(records, keys, now) {
  const recs = records.map((r) => (r && Array.isArray(r.keys) ? Object.assign({}, r, { keys: r.keys.slice() }) : r));
  const missing = [];
  let typed = false;
  let type = null;
  for (const key of keys) {
    const idx = matchRecord(recs, key, now);
    if (idx < 0) {
      if (!typed) missing.push(key);
      continue;
    }
    const r = recs[idx];
    type = type || r.type;
    if (r.type === "askuser-answer") {
      r.keys = r.keys.filter((k) => k !== key);
      if (r.keys.length === 0) recs[idx] = null;
    } else {
      recs[idx] = null;
      typed = true;
    }
  }
  return { records: recs.filter((r) => r !== null), missing, type };
}

// consumeApprovals(sid, keys, nowMs) -> { ok, missing, reason }. Every key or none: the file is
// left untouched unless all keys match a live record. Reads only this session's file.
function consumeApprovals(sid, keys, nowMs) {
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  const want = (Array.isArray(keys) ? keys : []).map(String);
  if (want.length === 0) return { ok: false, missing: [], reason: "no finding key" };
  let file;
  let raw;
  try {
    file = approvalPathFor(sid);
    raw = readRaw(file);
  } catch (_e) {
    return { ok: false, missing: want, reason: "approval file unreadable" };
  }
  if (raw === null) return { ok: false, missing: want, reason: "no approval record" };
  const state = parseApproval(raw, sid);
  if (!state) return { ok: false, missing: want, reason: "approval file invalid or of another session" };
  const taken = takeKeys(state.records, want, now);
  if (taken.missing.length > 0) return { ok: false, missing: taken.missing, reason: "no matching approval" };
  if (consumeExactFile(file, raw) !== "consumed") return { ok: false, missing: [], reason: "approval claim lost" };
  state.records = taken.records;
  if (state.records.length > 0 || state.pending.length > 0) {
    try {
      fs.writeFileSync(file, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    } catch (_e) { /* EEXIST: the hook's newer file wins; the remainder is dropped */ }
  }
  return { ok: true, missing: [], reason: taken.type };
}

// consumeApproval(sid, key, nowMs) -> { approved, reason }: the single-key form of consumeApprovals.
function consumeApproval(sid, key, nowMs) {
  const r = consumeApprovals(sid, [String(key)], nowMs);
  return { approved: r.ok, reason: r.reason };
}

module.exports = {
  FINDING_APPROVAL_MARKER_KIND,
  FINDING_APPROVAL_SKILL,
  APPROVAL_DIALOG_IDS,
  BUNDLE_DIALOG_IDS,
  BUNDLE_MAX_KEYS,
  APPROVAL_LABEL_MAX_CHARS,
  APPROVAL_MAX_AGE_MS,
  APPROVAL_FUTURE_TOLERANCE_MS,
  KEY_RE,
  findingKey,
  titleKey,
  isApprovalDialog,
  approvalPathFor,
  promptInvokesFilingSkill,
  writeTypedCommand,
  removeApprovalFile,
  addPending,
  takePendingAndRecord,
  bundleTag,
  neutralizeTags,
  labelKeys,
  consumeApprovals,
  consumeApproval,
};

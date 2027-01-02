"use strict";
// hooks/lib/finding-approval/store.js — the append-only approval record and the id of the user's latest
// input. Hooks append what the user did; G0 appends `used` rows. Rows are never rewritten, so a reader
// decides what still counts. Format and validity rules: docs/architecture/claude-code/filing-approval.md.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { sameKeySet, alive } = require("./keys");
const { parseRows } = require("./issued");

const FINDING_APPROVAL_MARKER_KIND = "finding-filing-approval";
const PROMPT_KIND = "finding-filing-prompt";
const REPLACE_RETRY_MS = 1000;
const REPLACE_STEP_MS = 20;

const newId = () => crypto.randomBytes(8).toString("hex");

function pathOf(sid, kind) {
  const { getSessionStateDir } = require("../../workflow-state/state-io/state-root");
  return path.join(getSessionStateDir(sid), `${sid}.${kind}`);
}
const approvalPathFor = (sid) => pathOf(sid, FINDING_APPROVAL_MARKER_KIND);
const promptPathFor = (sid) => pathOf(sid, PROMPT_KIND);

function readPromptId(sid) {
  try {
    const { id } = JSON.parse(fs.readFileSync(promptPathFor(sid), "utf8"));
    return typeof id === "string" && id !== "" ? id : null;
  } catch (_e) {
    return null;
  }
}

// ensurePromptId(sid) -> the current id, made with `wx` when no input has left one yet, or null.
function ensurePromptId(sid) {
  const current = readPromptId(sid);
  if (current) return current;
  const file = promptPathFor(sid);
  const id = newId();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ id }), { flag: "wx", mode: 0o600 });
    return id;
  } catch (_e) {
    return readPromptId(sid);
  }
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// replacePromptId(sid) -> the new id, or null when it could not be put in place.
function replacePromptId(sid) {
  const file = promptPathFor(sid);
  const id = newId();
  const tmp = `${file}.writing-${newId()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ id }), { mode: 0o600 });
    for (const deadline = Date.now() + REPLACE_RETRY_MS; ;) {
      try {
        fs.renameSync(tmp, file);
        return id;
      } catch (e) {
        if (Date.now() >= deadline) throw e;
        pause(REPLACE_STEP_MS);
      }
    }
  } catch (_e) {
    try { fs.unlinkSync(tmp); } catch (_e2) { /* the sweep removes it */ }
    return null;
  }
}

function appendEvent(sid, promptId, event, fields) {
  const file = approvalPathFor(sid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const row = { event, prompt_id: promptId, at: new Date().toISOString(), ...fields };
  fs.appendFileSync(file, `\n${JSON.stringify(row)}`, { mode: 0o600 });
}

function readRows(sid) {
  let text;
  try { text = fs.readFileSync(approvalPathFor(sid), "utf8"); } catch (_e) { return []; }
  return parseRows(text).filter((r) => typeof r.event === "string");
}

const isHumanPending = (r) => r.event === "pending" && r.route !== "answered" && r.input_had_answers === false;
const isReply = (r) => r.event === "answer" || r.event === "deferred";

// answeredIds(rows) -> the tool_use_ids that already have an answer or a deferred answer.
const answeredIds = (rows) => new Set(rows.filter(isReply).map((r) => r.tool_use_id));

function dropRepeatedReplies(rows) {
  const seen = new Set();
  return rows.filter((r) => {
    if (!isReply(r)) return true;
    if (seen.has(r.tool_use_id)) return false;
    seen.add(r.tool_use_id);
    return true;
  });
}

// A failed id replacement leaves `void`: rows before it, answers to dialogs shown before it and any
// later `prompt` row (its writer read the old id) no longer count. A later deferred answer does.
function afterVoid(rows) {
  const at = rows.findLastIndex((r) => r.event === "void");
  if (at === -1) return rows;
  const before = new Set(rows.slice(0, at).filter((r) => r.event === "pending").map((r) => r.tool_use_id));
  return rows.slice(at + 1).filter((r) => r.event !== "prompt" && !(r.event === "answer" && before.has(r.tool_use_id)));
}

const currentRows = (all, promptId) => afterVoid(dropRepeatedReplies(all.filter((r) => r.prompt_id === promptId)));

const recordsIn = (row) => {
  if (row.event === "prompt") return [row.record];
  return isReply(row) && Array.isArray(row.records) ? row.records : [];
};

const listOf = (v) => (Array.isArray(v) ? v : []);
// shownKeysOf(row) -> the keys of the findings this row put in front of the user.
const shownKeysOf = (row) => listOf(row.event === "deferred" ? row.shown_keys : isHumanPending(row) && row.issued && row.issued.shown_keys);

const claimKeys = (claim) => [...listOf(claim.findingKeys), claim.titleKey].filter(Boolean);

// slotFor(record, claim, used) -> the unspent slot that is exactly this finding, or -1.
function slotFor(record, claim, used) {
  const free = (slot) => !used.has(`${record.id}:${slot}`);
  if (record.keys === null) return free(0) ? 0 : -1;
  const wanted = [listOf(claim.findingKeys), claim.titleKey ? [claim.titleKey] : []];
  return listOf(record.keys).findIndex((set, i) => free(i) && Array.isArray(set) && wanted.some((w) => sameKeySet(set, w)));
}

// usableIn(rows, claim, nowMs) -> [{record, slot}], newest first. Showing this finding to the user
// again, or answering such a dialog late, ends every earlier record for it. An approval to file without a
// review (unreviewed_sha256) is never an ordinary one; unreviewed.js reads it.
function usableIn(rows, claim, nowMs) {
  const keys = new Set(claimKeys(claim));
  const used = new Set(rows.filter((r) => r.event === "used").map((r) => `${r.record_id}:${r.slot}`));
  const out = [];
  let superseded = false;
  for (const row of [...rows].reverse()) {
    if (superseded) break;
    for (const record of recordsIn(row).slice().reverse()) {
      if (!record || typeof record !== "object" || !record.id || record.unreviewed_sha256 || !alive(record.at, nowMs)) continue;
      const slot = slotFor(record, claim, used);
      if (slot !== -1) out.push({ record, slot });
    }
    superseded = shownKeysOf(row).some((k) => keys.has(k));
  }
  return out;
}

const clock = (nowMs) => (typeof nowMs === "number" ? nowMs : Date.now());

// readUsable(sid, claim, nowMs) -> {prompt_id, records}; claim is {findingKeys, titleKey}.
function readUsable(sid, claim, nowMs) {
  const promptId = readPromptId(sid);
  if (!promptId) return { prompt_id: null, records: [] };
  return { prompt_id: promptId, records: usableIn(currentRows(readRows(sid), promptId), claim, clock(nowMs)).map((u) => u.record) };
}

// consumeRecord(sid, {promptId, record, claim}, nowMs) -> {ok, reason}. The first `used` row of a slot
// owns it: the rows before the appended one are judged again, and the id is read last, so a claim
// lost to another gate, to a newer dialog about the finding or to a new input is a failure.
function consumeRecord(sid, { promptId, record, claim }, nowMs) {
  const find = (rows) => usableIn(currentRows(rows, promptId), claim, clock(nowMs)).find((u) => u.record.id === record.id);
  const hit = find(readRows(sid));
  if (!hit) return { ok: false, reason: "approval no longer usable" };
  const nonce = newId();
  try {
    appendEvent(sid, promptId, "used", { record_id: record.id, slot: hit.slot, nonce });
  } catch (_e) {
    return { ok: false, reason: "approval use could not be recorded" };
  }
  const rows = readRows(sid);
  const mine = rows.findIndex((r) => r.event === "used" && r.nonce === nonce);
  const still = mine === -1 ? undefined : find(rows.slice(0, mine));
  if (!still || still.slot !== hit.slot) return { ok: false, reason: "approval claim lost" };
  if (readPromptId(sid) !== promptId) return { ok: false, reason: "a newer user input replaced the approval" };
  return { ok: true, reason: record.type };
}

module.exports = {
  FINDING_APPROVAL_MARKER_KIND, PROMPT_KIND, newId, approvalPathFor, promptPathFor, readPromptId, ensurePromptId, replacePromptId,
  appendEvent, readRows, currentRows, recordsIn, shownKeysOf, isHumanPending, answeredIds, readUsable, consumeRecord,
};

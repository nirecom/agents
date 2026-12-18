"use strict";
// hooks/lib/record-to-receipt/recover.js — the late recovery of a presentation receipt (#2935 b1): a
// record whose Stop was cut short becomes its receipt from the final text of a closed turn. A text the
// Stop blocked never does (fail closed, three checks): Stop hook feedback after the text in its turn,
// the record's blockedAt mark (record-to-receipt markBlocked), and the Stop's own judgment
// (presentation-turn judgePresentationTurn) run again on that turn. Each record keeps a cursor
// (recoveryFrom) past the closed turns already read, so a later read covers only newer turns.

const TR = require("../transcript-reader");
const PREC = require("../presentation-record");
const RR = require("../record-to-receipt");
const { inTrailingLinkRun } = require("../plan-link-turn-check");

// A background (Stop) recovery gives a record up after this many reads the budget cut short; the
// CONFIRM / USER_VERIFIED recovery still tries it.
const MAX_BACKGROUND_CUTS = 3;
const STOP_FEEDBACK_RE = /^\s*Stop hook feedback:/;
const { timeOf } = RR;

function isStopFeedback(e) {
  if (!e || e.type !== "user") return false;
  const c = e.message && e.message.content;
  if (typeof c === "string") return STOP_FEEDBACK_RE.test(c);
  return Array.isArray(c) && c.some((it) => it && it.type === "text" && STOP_FEEDBACK_RE.test(String(it.text)));
}

// closedTurns(entries) -> {turns, boundaryAt}: turns newest first, each {entries, final: {entry, text},
// fedBack} for a turn a later real prompt closes on a final text (none when its last text or tool_use
// item is a tool_use); fedBack when Stop hook feedback follows that final text. boundaryAt is the
// timestamp of the last real prompt: every turn before it was read.
function closedTurns(entries) {
  const turns = [];
  let cur = [];
  let last = null;
  let fedBack = false;
  let boundaryAt = null;
  for (const e of entries) {
    if (isStopFeedback(e)) {
      if (last) fedBack = true;
      cur.push(e);
      continue;
    }
    if (TR.isRealUserPrompt(e)) {
      if (last && last.text !== null) turns.push({ entries: cur, final: last, fedBack });
      cur = [e];
      last = null;
      fedBack = false;
      boundaryAt = e.timestamp;
      continue;
    }
    cur.push(e);
    const c = e && e.type === "assistant" && e.message && e.message.content;
    if (!Array.isArray(c)) continue;
    for (const it of c) {
      if (it && it.type === "text" && typeof it.text === "string") last = { entry: e, text: it.text };
      else if (it && it.type === "tool_use") last = { entry: e, text: null };
      else continue;
      fedBack = false;
    }
  }
  return { turns: turns.reverse(), boundaryAt };
}

// judgeTurn(sid, turn, probes, deadlineAt) -> "ok" | "blocked" | "unknown": the Stop's judgment of
// the turn as it closed. A throw or a spent budget is unknown, never ok.
function judgeTurn(sid, turn, probes, deadlineAt) {
  try {
    const PT = require("../presentation-turn");
    const tail = Object.assign({ entries: turn.entries }, TR.tailOf(turn.entries));
    const v = PT.judgePresentationTurn(Object.assign({ sid, markers: [], tail }, probes));
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) return "unknown";
    return v && v.block ? "blocked" : "ok";
  } catch (_) {
    return "unknown";
  }
}

function floorOf(record) {
  const v = record.versions && record.versions[0];
  const first = timeOf(v && v.recordedAt) ?? timeOf(record.recordedAt);
  const from = timeOf(record.recoveryFrom);
  return first === null ? null : Math.max(first, from ?? first);
}

// tryRecord(ctx, p, turns) -> "formed" | "none" | "unknown" for one pending record: the newest
// matching closed turn that passes every check forms the receipt.
function tryRecord(ctx, { member, record, floor }, turns) {
  const blockedAt = timeOf(record.blockedAt);
  for (const turn of turns) {
    const { entry, text } = turn.final;
    const at = timeOf(entry.timestamp);
    if (at !== null && at < floor) continue;
    if (!inTrailingLinkRun(text, RR.lineLinkOf(member, record))) continue;
    if (turn.fedBack || (blockedAt !== null && (at === null || at <= blockedAt))) continue;
    const verdict = judgeTurn(ctx.sid, turn, ctx.probes, ctx.deadlineAt);
    if (verdict === "unknown") return "unknown";
    if (verdict === "blocked") continue;
    const version = RR.pickVersion(record, entry.timestamp);
    if (!version || !inTrailingLinkRun(text, RR.lineLinkOf(member, record, version))) continue;
    const uuid = typeof entry.uuid === "string" ? entry.uuid : "";
    return RR.formReceipt(ctx.sid, member, record, version, uuid) ? "formed" : "unknown";
  }
  return "none";
}

// recoverPending({sid, transcriptPath, deadline, excludeTurnId, members, probes, background}) -> the
// members recovered. One bounded tail read reaches back to the oldest pending record's floor (its
// first version, or its cursor). A deadline cut or a bound not reached forms nothing and counts a cut;
// a record no closed turn recovers moves its cursor to the last real prompt. Never throws.
function recoverPending({ sid, transcriptPath, deadline, excludeTurnId, members, probes, background } = {}) {
  const recovered = [];
  try {
    const pending = RR.pendingRecords(sid, { excludeTurnId, members })
      .filter((p) => !(background === true && Number(p.record.recoveryCuts) >= MAX_BACKGROUND_CUTS))
      .map((p) => Object.assign(p, { floor: floorOf(p.record) }))
      .filter((p) => p.floor !== null);
    if (pending.length === 0 || typeof transcriptPath !== "string" || transcriptPath === "") return recovered;
    const floor = Math.min(...pending.map((p) => p.floor));
    const deadlineAt = typeof deadline === "number" ? deadline : undefined;
    const tail = TR.readTurnTail({
      input: { transcript_path: transcriptPath, session_id: sid },
      reachedBy: (e) => { const at = timeOf(e && e.timestamp); return at !== null && at < floor; },
      deadlineAt,
    });
    if (!tail || tail.complete !== true || (deadlineAt !== undefined && Date.now() >= deadlineAt)) {
      for (const { member, record } of pending) {
        PREC.markRecord(sid, member, record.recordId, { recoveryCuts: (Number(record.recoveryCuts) || 0) + 1 });
      }
      return recovered;
    }
    const { turns, boundaryAt } = closedTurns(tail.entries || []);
    const ctx = { sid, deadlineAt, probes: probes || require("../presentation-turn").probesFor(deadlineAt ?? Date.now() + 5000, { sid }) };
    for (const p of pending) {
      const outcome = tryRecord(ctx, p, turns);
      if (outcome === "formed") recovered.push(p.member);
      const to = timeOf(boundaryAt);
      if (outcome === "none" && to !== null && to > p.floor) {
        PREC.markRecord(sid, p.member, p.record.recordId, { recoveryFrom: boundaryAt });
      }
    }
  } catch (_) { /* recovery is a backstop: the record stays for the next try */ }
  return recovered;
}

module.exports = { MAX_BACKGROUND_CUTS, closedTurns, recoverPending };

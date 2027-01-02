"use strict";
// bin/lib/filing-dialog.js — builds the filing-approval dialogs and leaves the issued record that lets
// their answers count (#3329). Used by bin/filing-approval-dialog and `consult dialog`.

const { resolveConvLang } = require("../../hooks/lib/conv-lang");
const dOis = require("../../hooks/lib/qcd-kpi/d-ois-line");
const { appendIssued, normalizeText, APPROVAL_LABEL_MAX_CHARS } = require("../../hooks/lib/finding-approval");

const isJapanese = () => resolveConvLang() === "japanese";

function fit(text, tail, max) {
  const room = max - tail.length;
  const s = String(text);
  return s.length <= room ? `${s}${tail}` : `${s.slice(0, Math.max(0, room - 3)).trimEnd()}...${tail}`;
}

// joins(labels) -> [{text, members}]: what every choice of these labels reads as, joined in any order.
function joins(labels) {
  const out = [];
  const walk = (text, members) => {
    if (members.length > 0) out.push({ text, members });
    labels.forEach((label, i) => {
      if (!members.includes(i)) walk(members.length > 0 ? `${text}, ${label}` : label, [...members, i]);
    });
  };
  walk("", []);
  return out;
}

const setId = (members) => [...members].sort((a, b) => a - b).join("+");

// The members of the first two different choices that read the same, or null.
function clash(labels) {
  const seen = new Map();
  for (const { text, members } of joins(labels)) {
    const other = seen.get(text);
    if (other && setId(other) !== setId(members)) return [...other, ...members];
    seen.set(text, members);
  }
  return null;
}

// distinctLabels(groups) -> the labels per question, cut to the limit; a number is added wherever a label
// repeats in the payload or a comma-joined answer could mean two different choices.
function distinctLabels(groups) {
  let n = 0;
  const items = groups.map((labels) => labels.map((text) => ({ text: normalizeText(text), number: ++n, on: false })));
  const shownAs = (it) => normalizeText(fit(it.text, it.on ? ` (${it.number})` : "", APPROVAL_LABEL_MAX_CHARS));
  const turnOnLast = (candidates) => {
    const off = candidates.filter((it) => !it.on);
    if (off.length === 0) return false;
    off.reduce((a, b) => (b.number > a.number ? b : a)).on = true;
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    const all = items.flat();
    for (const it of all) {
      const same = all.filter((o) => shownAs(o) === shownAs(it));
      if (same.length > 1 && turnOnLast(same)) changed = true;
    }
    for (const group of items) {
      const hit = clash(group.map(shownAs));
      if (hit && turnOnLast(hit.map((i) => group[i]))) changed = true;
    }
  }
  return items.map((group) => group.map(shownAs));
}

// withDOis(questions) -> questions whose first one opens with the last D-OIS value (#3383); a failure to get it only
// changes that line, never stops the dialog.
function withDOis([first, ...rest]) {
  const lang = resolveConvLang();
  let line;
  try { line = dOis.dOisLine({ now: new Date(), lang }); } catch { line = dOis.unreadableLine(lang); }
  return [{ ...first, question: `${line}\n${first.question}` }, ...rest];
}

// issueDialog(sid, {dialogId, questions, approvals, shown, shownKeys, recordsApproval, unreviewedSha}) -> the payload.
// unreviewedSha: the final artifact the answer approves without a review (#3342).
// Throws when the record cannot be written: without it the answer would approve nothing.
function issueDialog(sid, { dialogId, questions: asked, approvals, shown, shownKeys, recordsApproval = true, unreviewedSha }) {
  const questions = withDOis(asked);
  appendIssued(sid, {
    dialog_id: dialogId, questions, approvals, shown, shown_keys: [...new Set(shownKeys)], records_approval: recordsApproval,
    ...(unreviewedSha && { unreviewed_sha256: unreviewedSha }),
  });
  return { questions, metadata: { source: dialogId } };
}

module.exports = { isJapanese, fit, distinctLabels, issueDialog };

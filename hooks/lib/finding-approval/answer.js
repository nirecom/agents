"use strict";
// hooks/lib/finding-approval/answer.js — turns the user's answer to an issued dialog into records.
// A chosen option is an approval by itself; as soon as the user also wrote something, the choice and
// the words become one utterance for Jev, so that a refusing note is never overruled by the option.

const { FINAL_LIST_ID } = require("./keys");
const { normalizeText } = require("./issued");
const { newId } = require("./store");

const TEXT_MAX_CHARS = 4000;
const CONTEXT_MAX_CHARS = 4000;

const listOf = (v) => (Array.isArray(v) ? v : []);
const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function record(type, dialogId, keys, extra) {
  return { id: newId(), type, dialog_id: dialogId, keys, slots: keys === null ? 1 : keys.length, at: new Date().toISOString(), ...extra };
}

const typedCommand = () => record("typed-command", null, null);

// utterance({via, dialogId, keys, text, context, items}) — words Jev judges later. A text over the
// limit is not stored: a cut one could lose the refusal in its second half.
function utterance({ via, dialogId = null, keys = null, text, context = "", items = [] }) {
  const body = text.length > TEXT_MAX_CHARS ? { too_long: true } : { text };
  return record("utterance", dialogId, keys, { via, ...body, context: context.slice(-CONTEXT_MAX_CHARS), items });
}

function approvalsOf(issued) {
  return listOf(issued.approvals).flatMap(listOf).filter((a) => a && a.approve === true);
}

function dialogContext(issued) {
  const lines = listOf(issued.questions).map((q) => String(q.question));
  const titles = listOf(issued.shown).map((s) => `- ${s.title}`);
  return [...lines, ...titles].join("\n");
}

// dialogUtterance(dialogId, issued, text) — words the user gave as the answer to this dialog.
function dialogUtterance(dialogId, issued, text) {
  const keys = approvalsOf(issued).map((a) => a.keys);
  return utterance({
    via: "dialog-text", dialogId, text, keys: keys.length === 0 || keys.includes(null) ? null : keys,
    context: dialogContext(issued), items: listOf(issued.shown),
  });
}

// closedDialogUtterance(dialogId, issued, text) — a prompt typed right after the dialog was closed.
function closedDialogUtterance(dialogId, issued, text) {
  const keys = dialogId === FINAL_LIST_ID ? approvalsOf(issued).map((a) => a.keys) : null;
  return utterance({ via: "dialog-closed", dialogId, keys, text, context: dialogContext(issued), items: listOf(issued.shown) });
}

const SEPARATOR_RE = /^\s*,\s*/;

// labelRun(labels, value) -> {picked, rest}: the comma-joined labels at the start of value. A label may
// hold a comma itself, so every split is tried; the one leaving the least text wins. A single-select
// question takes one label: whatever follows it is the user's own text.
function labelRun(labels, value, multi) {
  let best = { picked: [], rest: value };
  const walk = (rest, picked) => {
    if (rest.length < best.rest.length) best = { picked, rest };
    if (!multi && picked.length > 0) return;
    for (let i = 0; i < labels.length && best.rest !== ""; i++) {
      if (picked.includes(i) || labels[i] === "" || !rest.startsWith(labels[i])) continue;
      const after = rest.slice(labels[i].length);
      const sep = SEPARATOR_RE.exec(after);
      if (after === "" || sep) walk(sep ? after.slice(sep[0].length) : "", [...picked, i]);
    }
  };
  walk(value, []);
  return best;
}

// readAnswer(question, value) -> {picked: option indexes, words: free text}.
function readAnswer(question, value) {
  const labels = listOf(question.options).map((o) => normalizeText(o && o.label));
  if (Array.isArray(value)) {
    const picked = [];
    const words = [];
    for (const v of value) {
      const i = labels.indexOf(normalizeText(v));
      if (i === -1) words.push(String(v));
      else if (!picked.includes(i)) picked.push(i);
    }
    return { picked, words: words.filter((w) => w.trim() !== "") };
  }
  const text = normalizeText(value);
  const whole = labels.indexOf(text);
  if (whole !== -1) return { picked: [whole], words: [] };
  const { picked, rest } = labelRun(labels, text, question.multiSelect === true);
  if (picked.length === 0) return { picked, words: text === "" ? [] : [String(value).trim()] };
  return { picked, words: rest === "" ? [] : [rest] };
}

const noteOf = (annotations, name) => {
  const hit = Object.entries(isObj(annotations) ? annotations : {}).find(([q]) => normalizeText(q) === name);
  return hit && isObj(hit[1]) && typeof hit[1].notes === "string" ? hit[1].notes : "";
};

// recordsOf({dialogId, issued, answers, annotations}) -> the records of one answered dialog.
// annotations lists the objects that may hold the notes; the first one with a note for a question wins.
function recordsOf({ dialogId, issued, answers, annotations }) {
  if (issued.records_approval === false) return [];
  const questions = listOf(issued.questions);
  const names = questions.map((q) => normalizeText(q.question));
  const chosen = [];
  const perQuestion = names.map(() => []);
  const unmatched = [];
  let wrote = false;
  const say = (lines, words) => {
    wrote = true;
    lines.push(`Written text: ${words}`);
  };
  for (const [name, value] of Object.entries(isObj(answers) ? answers : {})) {
    const at = names.indexOf(normalizeText(name));
    if (at === -1) {
      if (normalizeText(value) !== "") say(unmatched, String(value));
      continue;
    }
    const { picked, words } = readAnswer(questions[at], value);
    for (const i of picked) {
      perQuestion[at].push(`Selected option: ${questions[at].options[i].label}`);
      chosen.push(listOf(listOf(issued.approvals)[at])[i]);
    }
    for (const w of words) say(perQuestion[at], w);
  }
  names.forEach((name, at) => {
    const note = listOf(annotations).map((a) => noteOf(a, name)).find((n) => n.trim() !== "");
    if (note) say(perQuestion[at], note);
  });
  // With several questions, a note stays beside the question it was written on.
  const headed = (own, at) => (own.length > 0 && questions.length > 1 ? [`Question: ${questions[at].question}`, ...own] : own);
  if (wrote) return [dialogUtterance(dialogId, issued, [...perQuestion.flatMap(headed), ...unmatched].join("\n"))];
  const unreviewed = issued.unreviewed_sha256 ? { unreviewed_sha256: issued.unreviewed_sha256 } : {};
  return chosen.filter((a) => a && a.approve === true).map((a) => record("askuser-answer", dialogId, a.keys === null ? null : [a.keys], unreviewed));
}

module.exports = { typedCommand, utterance, dialogUtterance, closedDialogUtterance, recordsOf, isObj, listOf };

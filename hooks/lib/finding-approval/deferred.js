"use strict";
// hooks/lib/finding-approval/deferred.js — an answer that arrives as a prompt after its dialog was
// closed: finds the dialog by its questions and splits the text into answers (#3329).

const { typedWords } = require("../leading-wrapper");
const { normalizeText } = require("./issued");
const { recordsOf, dialogUtterance, isObj, listOf } = require("./answer");

const ONE_RE = /^Answering your earlier question /;
const MANY_RE = /^Answering your earlier questions:\s*/;

const quoted = (question) => `"${normalizeText(question)}": `;

// after(text, head) -> the raw text behind head, matching any run of whitespace, or null.
function after(text, head) {
  const pattern = head.trim().split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const m = new RegExp(`^\\s*${pattern}\\s*`).exec(text);
  return m ? text.slice(m[0].length) : null;
}

// splitMany(body, questions) -> {matches, answers}: matches when the quoted questions open their list
// items in this order; answers is null when a value holds such an opening itself.
function splitMany(body, questions) {
  const lines = body.split(/\r?\n/);
  const values = [];
  let clean = true;
  for (let i = 0; i < lines.length;) {
    const rest = lines.slice(i).join("\n");
    const next = values.length < questions.length ? after(rest, `- ${quoted(questions[values.length])}`) : null;
    if (next !== null) {
      values.push([]);
      const used = rest.slice(0, rest.length - next.length).split("\n").length - 1;
      i += used;
      values[values.length - 1].push(next.split("\n")[0]);
    } else {
      if (values.length === 0) return { matches: false, answers: null };
      if (/^\s*- "/.test(lines[i])) clean = false;
      values[values.length - 1].push(lines[i]);
    }
    i++;
  }
  return { matches: values.length === questions.length, answers: clean ? values.map((v) => v.join("\n").trim()) : null };
}

function match(text, questions) {
  if (questions.length === 0) return { matches: false, answers: null };
  const many = MANY_RE.exec(text);
  if (many) return splitMany(text.slice(many[0].length), questions);
  const one = questions.length === 1 && ONE_RE.exec(text);
  const value = one ? after(text.slice(one[0].length), quoted(questions[0])) : null;
  return { matches: value !== null, answers: value === null ? null : [value] };
}

// deferredReply(prompt, pendings) -> {pending, records}, or null when no dialog has these questions.
// pendings are the unanswered dialogs, newest first.
function deferredReply(prompt, pendings) {
  const text = typedWords(prompt);
  for (const pending of pendings) {
    if (!isObj(pending.issued)) continue;
    const questions = listOf(pending.issued.questions).map((q) => String(q.question));
    const { matches, answers } = match(text, questions);
    if (!matches) continue;
    if (answers) {
      const byQuestion = Object.fromEntries(questions.map((q, i) => [q, answers[i]]));
      return { pending, records: recordsOf({ dialogId: pending.dialog_id, issued: pending.issued, answers: byQuestion, annotations: [] }) };
    }
    const silent = pending.issued.records_approval === false;
    return { pending, records: silent ? [] : [dialogUtterance(pending.dialog_id, pending.issued, text)] };
  }
  return null;
}

module.exports = { deferredReply };

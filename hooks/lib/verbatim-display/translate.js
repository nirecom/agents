"use strict";
// hooks/lib/verbatim-display/translate.js — what a renderer CLI answers (#3382): the body, or the items of it still
// to be translated into CONV_LANG. Segments are [{text, translate}]; joined, their texts are the source body.

const crypto = require("crypto");
const fs = require("fs");
const { resolveConvLang } = require("../conv-lang");
const REG = require("./registry");
const { queryDisplay, cycleStart } = require("./query");

const isObj = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const oneLine = (text) => text.replace(/\s*[\r\n]+\s*/g, " ").trim();
const translatable = (segments) => segments.filter((s) => s.translate).map((s, i) => ({ n: String(i + 1), text: oneLine(s.text) }));
const missingOf = (draft) => translatable(draft.segments).filter((it) => !(it.n in draft.received));

function composeBody(segments, received = {}, untranslated = 0) {
  let n = 0;
  const text = segments.map((s) => {
    if (!s.translate) return s.text;
    n += 1;
    return received[n] === undefined ? s.text : received[n];
  }).join("").replace(/\s+$/, "");
  return untranslated > 0 ? `${text}\n\nUntranslated items: ${untranslated}` : text;
}

function newDraft(segments) {
  return { id: crypto.randomUUID().slice(0, 13), created_at: new Date().toISOString(), segments, received: {}, returned: false };
}

// readSubmission(file) -> null (nothing submitted) | {draft, items}. A file of the wrong form is a submission of
// nothing, so a form that stays wrong still ends after two rounds.
function readSubmission(file) {
  if (!file) return null;
  try {
    const value = JSON.parse(fs.readFileSync(require("../branch-diff").toWindowsPath(file), "utf8"));
    if (isObj(value) && typeof value.draft === "string" && value.draft) return { draft: value.draft, items: isObj(value.items) ? value.items : {} };
  } catch (e) {
    process.stderr.write(`verbatim-display: translations not readable: ${e.message}\n`);
  }
  return { draft: null, items: {} };
}

function merge(draft, items) {
  for (const { n } of missingOf(draft)) {
    const given = typeof items[n] === "string" ? oneLine(items[n]) : "";
    if (given) draft.received[n] = given;
  }
}

// step(draft, submission) -> the answer to one call, changing draft as the submission asks.
function step(draft, submission) {
  const own = submission !== null && (submission.draft === null || submission.draft === draft.id);
  const second = draft.returned;
  if (own) merge(draft, submission.items);
  const missing = missingOf(draft);
  if (missing.length === 0 || (own && second)) {
    return { result: "BODY", body: composeBody(draft.segments, draft.received, missing.length) };
  }
  if (own) draft.returned = true;
  return { result: draft.returned ? "MISSING" : "TRANSLATE", draft: draft.id, items: missing };
}

const inCycle = (sid, draft) => (draft && Date.parse(draft.created_at) >= cycleStart(sid) ? draft : null);

// respond(sid, kind, build, {translations}) -> {result, status?, body?, draft?, items?}. build() -> segments, or null when
// there is nothing to show; it runs only when no body of this cycle is registered.
function respond(sid, kind, build, { translations } = {}) {
  const known = queryDisplay(sid, kind);
  if (known.body !== null) return { result: "BODY", status: known.status, body: known.body };
  const segments = build();
  if (segments === null) return { result: "NONE" };
  const submission = readSubmission(translations);
  const wanted = resolveConvLang() !== null && translatable(segments).length > 0;
  let answer = null;
  try {
    REG.updateRegistry(sid, kind, (reg) => {
      const draft = wanted ? inCycle(sid, reg.draft) || newDraft(segments) : null;
      answer = wanted ? step(draft, submission) : { result: "BODY", body: composeBody(segments) };
      if (answer.result !== "BODY") return { draft, entries: reg.entries };
      return { draft: null, entries: REG.withEntry(reg.entries, kind, answer.body) };
    });
  } catch (e) {
    process.stderr.write(`verbatim-display: ${kind} not registered: ${e.message}\n`);
    const body = answer && answer.result === "BODY" ? answer.body : composeBody(segments, {}, wanted ? translatable(segments).length : 0);
    return { result: "BODY", status: "undecidable", body };
  }
  return answer.result === "BODY" ? { ...answer, status: "unshown" } : answer;
}

const KEEP_LITERALS = "NOTE=Keep every path, URL, branch, number, state value and command inside an item exactly as written.";

function formatResponse(r) {
  if (r.result === "NONE") return "RESULT=NONE\n";
  if (r.result === "BODY") return `RESULT=BODY\nSTATUS=${r.status}\n---\n${r.body}\n`;
  const items = r.items.map((it) => `${it.n}. ${it.text}`).join("\n");
  return `RESULT=${r.result}\nDRAFT=${r.draft}\n${KEEP_LITERALS}\n---\n${items}\n`;
}

// takeTranslations(argv) -> {argv, translations, valid}: the renderer's own arguments without `--translations <path>`.
function takeTranslations(argv) {
  const i = argv.indexOf("--translations");
  if (i === -1) return { argv, translations: null, valid: true };
  const rest = [...argv.slice(0, i), ...argv.slice(i + 2)];
  return { argv: rest, translations: argv[i + 1], valid: Boolean(argv[i + 1]) && !rest.includes("--translations") };
}

module.exports = { respond, formatResponse, composeBody, takeTranslations };

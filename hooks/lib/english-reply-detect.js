"use strict";
// English reply detection (#3280 change 6): under CONV_LANG=japanese, flags a main-session text block
// written in English, so the reinject can attach one correction. Precision first: a block that holds any
// Japanese (CJK) after stripping code, quotes, tables, sentinels, URLs and paths is never flagged, and a
// flagged block needs one sentence of 4+ English words of which 2+ are function words.
// lang-check: ignore (the Japanese quote brackets and full stop in the regexes are what the detector matches)

const { hasCJK } = require("./detect-cjk");
const { readWindow } = require("./transcript-reader/tail-window");
const { isRealUserPrompt, textItemsOf } = require("./transcript-reader");

// The only CONV_LANG the detector applies to: the function-word list and the CJK test are Japanese-specific.
const JAPANESE_ONLY = "japanese";
const CORRECTION_LINE = "[conv-lang correction] Your last text to the user was in English.";
const FUNC = new Set(("the a an is are was were be been to of and or but for with in on at it this that these those "
  + "i i'll i'm i've we you not now next will can could would should has have had so then from by as if when because while").split(" "));

const appliesTo = (convLang) => convLang === JAPANESE_ONLY;

const strip = (t) => t.replace(/```[\s\S]*?(```|$)/g, "\n").replace(/`[^`\n]*`/g, " ")
  .replace(/<<[^\n]*>>/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, " ").replace(/https?:\S+/g, " ")
  .replace(/^\s*[>|].*$/gm, " ").replace(/"[^"\n]*"|「[^」\n]*」/g, " ")
  .replace(/\S*[\\/_]\S*/g, " ");

const words = (s) => s.match(/[A-Za-z][A-Za-z'’]*/g) || [];
const funcs = (w) => w.filter((x) => FUNC.has(x.toLowerCase().replace("’", "'"))).length;
const sentences = (t) => t.split(/\n+|(?<=[.!?:])\s+|(?<=。)/).map((s) => s.trim()).filter(Boolean);
const englishSentence = (s) => {
  if (hasCJK(s)) return false;
  const w = words(s);
  return w.length >= 4 && funcs(w) >= 2;
};

// isEnglishReply(text) -> true when the stripped block has no CJK and holds one English sentence.
function isEnglishReply(text) {
  if (typeof text !== "string" || !text) return false;
  const t = strip(text);
  return !hasCJK(t) && sentences(t).some(englishSentence);
}

const isPrompt = (e) => isRealUserPrompt(e) && e.isSidechain !== true;
const isMainText = (e) => e && e.type === "assistant" && e.isSidechain !== true
  && !(e.message && e.message.model === "<synthetic>") && textItemsOf(e).length > 0;

// latestMainTextBlock(transcriptPath, deadlineAt) -> {key, text} of the turn's latest main text block,
// null when the turn has none (or the record has no uuid / message.id), undefined when undecidable.
function latestMainTextBlock(transcriptPath, deadlineAt) {
  const boundary = () => (batch) => batch.some((e) => isPrompt(e) || isMainText(e));
  const win = readWindow(transcriptPath, { deadlineAt, boundary });
  if (!win) return null;
  for (let i = win.entries.length - 1; i >= 0; i--) {
    const e = win.entries[i];
    if (isPrompt(e)) return null;
    if (!isMainText(e)) continue;
    const key = typeof e.uuid === "string" && e.uuid ? e.uuid : e.message && typeof e.message.id === "string" && e.message.id ? e.message.id : null;
    return key ? { key, text: textItemsOf(e).slice(-1)[0] } : null;
  }
  return win.complete ? null : undefined;
}

module.exports = { JAPANESE_ONLY, CORRECTION_LINE, appliesTo, isEnglishReply, latestMainTextBlock };

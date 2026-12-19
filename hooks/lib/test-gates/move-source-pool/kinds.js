"use strict";
// What one move source lends to the pool (#3207), counted by the gates' own judges on its HEAD blob
// and its after blob (null for a D row). src: { rel, lang, head, after, headBuf, afterBuf, shrunk }
// with head / after in-memory files (source.js). A judge infra error throws (the source is skipped).

const S = require("../source");
const LMJ = require("../language-match/judge");
const { headerTokens } = require("../language-match/exception");
const { cases } = require("../language-match/pairing");
const { codeLines, unitCount } = require("../language-match/case-addition");
const CM = require("../case-markers");
const { keysOf } = require("../self-impl-judge");
const { harnessMode, missingHarness, captured } = require("../frontmatter/staged");
const { isTestEntrypoint } = require("../frontmatter/rules");
const { normalizeContent } = require("../frontmatter/content");
const PR = require("../prose-read");

const dropDot = (t) => (t.startsWith("./") ? t.slice(2) : t);

// lost(headKeys, afterKeys) -> [[key, n]]: per key, the HEAD count minus the after count when above 0.
function lost(headKeys, afterKeys) {
  const n = new Map();
  for (const k of headKeys) n.set(k, (n.get(k) || 0) + 1);
  for (const k of afterKeys) if (n.has(k)) n.set(k, n.get(k) - 1);
  return [...n].filter(([, c]) => c > 0);
}

const caseKeys = (keys) => keys.filter((k) => k.key.startsWith("case:")).map((k) => `case:${dropDot(k.key.slice(5))}`);

// lm(src, root) -> { header: [token], cases: [[key, n]], addition: { units, lines } | null } or null
// when the test language is not judged.
function lm(src, root) {
  const jh = LMJ.judge(src.head, src.rel, null, { root });
  const ja = src.after ? LMJ.judge(src.after, src.rel, null, { root }) : { rc: 0, keys: [] };
  if (jh.rc === 2 || ja.rc === 2) throw new Error(`language-match judge rc=2 for ${src.rel}`);
  if (jh.rc === 3) return null;
  const hk = jh.keys || [];
  const ak = ja.keys || [];
  const header = hk.length > ak.length ? headerTokens(src.head, src.rel, "tests").map(dropDot) : [];
  let addition = null;
  if (cases(src.head, src.rel).state !== "conforming") {
    const entry = src.entry;
    const hu = unitCount(entry, src.head);
    const au = src.after ? unitCount(entry, src.after) : { count: 0 };
    const units = hu.why === undefined && au.why === undefined ? Math.max(0, hu.count - au.count) : null;
    const lines = Math.max(0, codeLines(src.head, src.rel) - (src.after ? codeLines(src.after, src.rel) : 0));
    addition = { units, lines };
  }
  return { header, cases: lost(caseKeys(hk), caseKeys(ak)), addition };
}

const highOf = (j, code) => j.lines.filter((l) => /^HIGH:/.test(l.text) && l.text.includes(`code=${code}`)).length;

// cm(src) -> { markerless, malformed }.
function cm(src) {
  const jh = CM.judge(src.head, src.rel);
  if (jh.readerFailed) throw new Error(`case-marker reader failed for ${src.rel}`);
  const ja = src.after ? CM.judge(src.after, src.rel) : { lines: [] };
  return {
    markerless: src.shrunk && highOf(jh, "MISSING_CASE_MARKERS") > 0,
    malformed: Math.max(0, highOf(jh, "MALFORMED_CASE_MARKER") - highOf(ja, "MALFORMED_CASE_MARKER")),
  };
}

// fm(src, root) -> { harnessless, selfImpl: [[key, n]] }.
function fm(src, root) {
  const io = { repoRoot: root, isFile: (p) => S.isFile(p) };
  const mode = harnessMode(io);
  const text = captured(src.headBuf);
  const harnessless = src.shrunk && missingHarness(io, mode, isTestEntrypoint(src.rel, root), text);
  if (mode === "off") return { harnessless, selfImpl: [] };
  const keys = (buf) => keysOf(S.mem(src.rel, Buffer.from(normalizeContent(captured(buf)), "utf8")), src.rel);
  const hk = keys(src.headBuf);
  const ak = src.afterBuf ? keys(src.afterBuf) : [];
  return { harnessless, selfImpl: hk && ak ? lost(hk, ak) : [] };
}

// pr(src) -> [[key, n]]: the prose-read finding keys (prose-read.js keyOf) the source lost.
function pr(src) {
  const keys = (file) => (file ? PR.findingsOf(file, src.rel) || [] : []).map(PR.keyOf);
  return lost(keys(src.head), keys(src.after));
}

module.exports = { lm, cm, fm, pr };

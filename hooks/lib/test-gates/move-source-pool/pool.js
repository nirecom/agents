"use strict";
// The move-source pool (#3207): what the same commit's (or working tree's) move sources already had
// at HEAD, per kind and test language, so a moved test does not re-trigger it. A source is a D or
// M row under tests/ (tests/_archive/ and tests/lib/ excluded); A rows never are. Each kind group is
// computed on first use; a source whose blob or judge fails is skipped with one stderr line.
// Design: docs/architecture/claude-code/case-marker-gate.md (Move-source pool).

const R = require("../registry");
const S = require("../source");
const { codeLines } = require("../language-match/case-addition");
const K = require("./kinds");
const PR = require("../prose-read");

const EXCLUDED = /^tests\/(_archive|lib)\//;
const GROUP = {
  lmHeader: "lm", lmCase: "lm", lmAddition: "lm", cmMarkerless: "cm", cmMalformed: "cm", fmHarnessless: "fm", fmSelfImpl: "fm",
  prRead: "pr",
};

const isSource = (r) => (r.status === "D" || r.status === "M") && r.path.startsWith("tests/") && !EXCLUDED.test(r.path);

function supportedMatch(rel) {
  try {
    const m = R.match(rel);
    return m && m.status === "supported" ? m : null;
  } catch {
    return null;
  }
}

// createPool({ root, rows, headOf(rel), afterOf(rel), merging }) -> { take, has, remaining, drop }.
// headOf / afterOf give a Buffer (afterOf is asked for M rows only); merging gives an empty pool.
function createPool({ root, rows, headOf, afterOf, merging }) {
  const store = new Map();
  const built = new Set();
  const candidates = merging ? [] : (rows || []).filter(isSource);
  let sources = null;
  const warn = (rel, e) => process.stderr.write(`move-source-pool: ${rel} not used as a move source (${(e && e.message) || e})\n`);

  const slot = (kind, lang) => {
    if (!store.has(kind)) store.set(kind, new Map());
    const byLang = store.get(kind);
    if (!byLang.has(lang)) byLang.set(lang, new Map());
    return byLang.get(lang);
  };
  const add = (kind, lang, key, n) => {
    const s = slot(kind, lang);
    s.set(key, (s.get(key) || 0) + n);
  };

  const load = () => {
    if (sources) return sources;
    sources = [];
    if (candidates.length === 0 || !R.tryReg()) return sources;
    for (const r of candidates) {
      const m = supportedMatch(r.path);
      if (!m) continue;
      try {
        const headBuf = headOf(r.path);
        if (!headBuf) throw new Error("HEAD blob not read");
        const afterBuf = r.status === "M" ? afterOf(r.path) : null;
        if (r.status === "M" && !afterBuf) throw new Error("after blob not read");
        const head = S.mem(r.path, headBuf);
        const after = afterBuf ? S.mem(r.path, afterBuf) : null;
        const shrunk = !after || codeLines(after, r.path) < codeLines(head, r.path);
        sources.push({ rel: r.path, lang: m.id, entry: m.entry, headBuf, afterBuf, head, after, shrunk });
      } catch (e) {
        warn(r.path, e);
      }
    }
    return sources;
  };

  const lend = {
    lm: (src) => {
      const r = K.lm(src, root);
      if (!r) return;
      for (const tok of r.header) slot("lmHeader", src.lang).set(tok, 1);
      for (const [key, n] of r.cases) add("lmCase", src.lang, key, n);
      if (!r.addition) return;
      const a = slot("lmAddition", src.lang);
      a.set("lines", (a.get("lines") || 0) + r.addition.lines);
      if (r.addition.units === null || a.get("unitsUnavailable")) {
        a.delete("units");
        a.set("unitsUnavailable", 1);
      } else a.set("units", (a.get("units") || 0) + r.addition.units);
    },
    cm: (src) => {
      const r = K.cm(src);
      if (r.markerless) slot("cmMarkerless", src.lang).set("", 1);
      if (r.malformed > 0) add("cmMalformed", src.lang, "", r.malformed);
    },
    fm: (src) => {
      const r = K.fm(src, root);
      if (r.harnessless) slot("fmHarnessless", src.lang).set("", 1);
      for (const [key, n] of r.selfImpl) add("fmSelfImpl", src.lang, key, n);
    },
    pr: (src) => {
      for (const [key, n] of K.pr(src)) add("prRead", src.lang, key, n);
    },
  };
  const build = (kind) => {
    const group = GROUP[kind];
    if (!group || built.has(group)) return;
    built.add(group);
    for (const src of load()) {
      try {
        lend[group](src);
      } catch (e) {
        warn(src.rel, e);
      }
    }
  };
  const countOf = (kind, lang, key) => {
    build(kind);
    const byLang = store.get(kind);
    const s = byLang && byLang.get(lang);
    return (s && s.get(key === undefined ? "" : key)) || 0;
  };

  return {
    has: (kind, lang, key) => countOf(kind, lang, key) > 0,
    take: (kind, lang, key, n = 1) => {
      if (n <= 0) return true;
      const k = key === undefined ? "" : key;
      const c = countOf(kind, lang, k);
      if (c < n) return false;
      store.get(kind).get(lang).set(k, c - n);
      return true;
    },
    // drop(kind, lang, key) — the key becomes absent (remaining() then gives units: null), not 0.
    drop: (kind, lang, key) => {
      build(kind);
      const byLang = store.get(kind);
      const s = byLang && byLang.get(lang);
      if (s) s.delete(key);
    },
    // remaining(kind, lang) -> { key: count } (lmAddition: { units | null, lines }), or null when none.
    remaining: (kind, lang) => {
      build(kind);
      const byLang = store.get(kind);
      const s = byLang && byLang.get(lang);
      if (!s) return null;
      if (kind === "lmAddition") return { units: s.has("units") ? s.get("units") : null, lines: s.get("lines") || 0 };
      return Object.fromEntries(s);
    },
  };
}

// caseMarkerExcused(pool, lang, text) — a new file's HIGH case-marker line its move sources already
// had: MISSING while a same-language source was markerless, MALFORMED one line per lost count.
function caseMarkerExcused(pool, lang, text) {
  if (!pool) return false;
  if (/code=MISSING_CASE_MARKERS\b/.test(text)) return pool.has("cmMarkerless", lang);
  if (/code=MALFORMED_CASE_MARKER\b/.test(text)) return pool.take("cmMalformed", lang, "", 1);
  return false;
}

// subtractCaseMarkers(j, pool, rel) — case-markers.js judge() output without the excused HIGH lines.
function subtractCaseMarkers(j, pool, rel) {
  if (!pool || !j.high) return j;
  const m = supportedMatch(rel);
  const lang = m ? m.id : null;
  const lines = j.lines.filter((l) => l.err || !/^HIGH:/.test(l.text) || !caseMarkerExcused(pool, lang, l.text));
  return { ...j, lines, high: lines.some((l) => !l.err && /^HIGH:/.test(l.text)) };
}

// subtractProseRead(j, pool, rel) — prose-read.js judge() output without the findings whose
// (tail, code) a move source lost, the earlier lines first.
function subtractProseRead(j, pool, rel) {
  if (!pool || !j.high) return j;
  const m = supportedMatch(rel);
  const lang = m ? m.id : null;
  return PR.report(j.rel, j.findings.filter((f) => !pool.take("prRead", lang, PR.keyOf(f), 1)));
}

module.exports = { createPool, caseMarkerExcused, subtractCaseMarkers, subtractProseRead };

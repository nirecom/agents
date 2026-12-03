"use strict";
// Whether a test is written in the language of the code it tests (#2507 D7; ports tlm_judge of
// bin/lib/test-language-match.sh). judge(file, match, head, { root }) -> { rc, lines, keys, reached }: rc 0 none,
// 1 lines printed, 2 the code-language table unreadable, 3 the test language not supported.
// file / head are paths or in-memory files; head null for a new file; root resolves targets.

const R = require("../registry");
const S = require("../source");
const { tokenLanguage, tokenLanguages } = require("../code-language");
const { headerTokens } = require("./exception");
const { cases, pair } = require("./pairing");
const { caseAddition } = require("./case-addition");

// A test entrypoint the case-marker gate also judges: a category file (a flat one in a flat repo)
// of root's .agents.json tests section and an entry with a caseMarkerReader, in a repo whose
// caseMarker is on (#2473). Uninitialized: <tests>/<legacy category>/<name> with the entry's
// helperLibrary present under root, as before.
function isEntrypoint(match, entry, root) {
  const r = root || ".";
  const l = R.layoutFor(r);
  const kind = R.placementOf(r, match).kind;
  if (kind !== "category" && !(kind === "flat" && l.initialized && l.categorization === "flat")) return false;
  if (!R.fieldValue(entry, "caseMarkerReader.file")) return false;
  if (l.initialized) return l.caseMarker === "on";
  const hl = R.fieldValue(entry, "helperLibrary.path");
  return Boolean(hl) && S.isFile(`${r}/${hl}`);
}

const dropDot = (t) => (t.startsWith("./") ? t.slice(2) : t);

function judge(file, match, head, opts = {}) {
  const root = opts.root || ".";
  let m;
  try {
    R.reg();
    m = R.match(match);
  } catch {
    return { rc: 2, lines: [] };
  }
  if (!m || m.status !== "supported") return { rc: 3, lines: [] };
  const testId = m.id;
  const lines = [];
  const seen = new Set();
  // Every occurrence, kept before the dedup: the merge 3-way (multi-baseline.js) counts them.
  const keys = [];
  let reached = false;
  // mismatch(target) -> { lang, shape } when the target's code languages (a directory: its tracked
  // files' union; an untracked file: by name) are known and testId is not among them.
  const mismatch = (target) => {
    let ids = tokenLanguages(target, { root });
    if (ids.length === 0) {
      const one = tokenLanguage(target, { root });
      ids = one ? [one] : [];
    }
    if (ids.length === 0 || ids.includes(testId)) return null;
    const shape = ids.map((id) => R.fieldValue(R.entryById(id), "newFileNameShape") || "-").join(",");
    return { lang: ids.join(","), shape };
  };
  const report = (line, target, mm) => {
    const text = `HIGH: ${match}${line ? ` line ${line}` : ""}: test language ${testId} does not match code language ${mm.lang} of ${target} (new file shape: ${mm.shape}) code=TEST_LANGUAGE_MISMATCH`;
    keys.push({ key: `${line ? "case" : "hdr"}:${target}`, text });
    if (seen.has(target)) return;
    seen.add(target);
    lines.push(text);
  };
  const judgeTarget = (line, target) => {
    const mm = mismatch(target);
    if (mm) report(line, target, mm);
  };
  // opts.pool (#3207): a new file's move-source pool (move-source-pool.js), a third baseline.
  const pool = !head && opts.pool ? opts.pool : null;
  const addition = (h) => {
    reached = true;
    const l = caseAddition(h, file, match, h ? undefined : carriedOf(pool, testId));
    if (l) lines.push(l);
  };
  const entry = isEntrypoint(match, m.entry, root);

  // opts.inherited: a new fragment's dispatcher HEAD header tokens (check.js), header level only.
  const known = new Set((head ? headerTokens(head, match, "tests") : opts.inherited || []).map(dropDot));
  const isKnown = (tok) => known.has(dropDot(tok)) || Boolean(pool && pool.has("lmHeader", testId, dropDot(tok)));
  const tokens = headerTokens(file, match, "tests");
  for (const tok of tokens) if (!isKnown(tok)) judgeTarget("", tok);
  const nTok = tokens.length;

  if (!head) {
    const c = cases(file, match);
    if (entry && c.state !== "conforming" && nTok !== 1) addition(null);
    for (const k of c.cases) {
      const mm = mismatch(k.target);
      if (mm && !(pool && pool.take("lmCase", testId, `case:${dropDot(k.target)}`, 1))) report(k.line, k.target, mm);
    }
  } else {
    const paired = pair(head, file, match);
    if (paired) {
      for (const k of paired) {
        const mm = mismatch(k.target);
        if (!mm) continue;
        if (k.kind === "paired" && mismatch(k.headTarget)) continue;
        report(k.line, k.target, mm);
      }
    } else if (!migration(head, file, match, judgeTarget) && entry && nTok !== 1) addition(head);
  }
  return { rc: lines.length ? 1 : 0, lines, keys, reached };
}

// carriedOf(pool, testId) — caseAddition's carried baseline, or undefined with no lmAddition left.
function carriedOf(pool, testId) {
  const r = pool ? pool.remaining("lmAddition", testId) : null;
  if (!r) return undefined;
  return {
    ...r,
    consume: (measure, n) => pool.take("lmAddition", testId, measure, Math.min(n, r[measure] || 0)),
    dropUnits: () => pool.drop("lmAddition", testId, "units"),
  };
}

// Markers put into a HEAD that was not conforming: false unless that is the shape. Otherwise every
// work case target is judged, except a key HEAD's Tests: header already held.
function migration(head, file, match, judgeTarget) {
  if (cases(head, match).state === "conforming") return false;
  const w = cases(file, match);
  if (w.state !== "conforming") return false;
  const known = new Set(headerTokens(head, match, "tests").map(dropDot));
  for (const k of w.cases) if (!known.has(k.target)) judgeTarget(k.line, k.target);
  return true;
}

module.exports = { judge, isEntrypoint };

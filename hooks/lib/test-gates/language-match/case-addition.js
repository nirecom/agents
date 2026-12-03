"use strict";
// The case-addition judgment (#2507 D7; ports bin/lib/test-language-match/case-addition.sh): when
// either version is not conforming, a case added there is caught by size instead of by target.
// caseAddition(head, file, match) -> the CASE_ADDED_WITHOUT_MARKERS line, or null. Units come
// from the case-count op, else both versions' code lines; a null head counts 0.

const R = require("../registry");
const P = require("../parts");
const S = require("../source");
const { addedOnlyData } = require("./case-notation");

const WHY = { 0: "no count in the answer", 1: "no case unit", 3: "no caseEmbedRules", 69: "runtime not installed", 70: "part unreachable" };

// codeLines(file, match) — lines neither blank nor starting (after leading blanks) with the prefix.
function codeLines(file, match) {
  if (!S.isFile(file)) return 0;
  const prefix = R.commentPrefix(match);
  const lines = S.textOf(file).split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.filter((l) => {
    const t = l.replace(/\r$/, "").replace(/^\s+/, "");
    return t && !(prefix && t.startsWith(prefix));
  }).length;
}

// unitCount(entry, file) -> { count } or { why }.
function unitCount(entry, file) {
  let rc = 3;
  let out = "";
  if (R.fieldValue(entry, "caseEmbedRules.file")) {
    const r = P.embed(entry, "case-count", file);
    rc = r.rc;
    out = String(r.stdout || "");
  }
  out = out.replace(/\n+$/, "").replace(/\r$/, "");
  if (rc === 0 && /^[0-9]+$/.test(out)) return { count: Number.parseInt(out, 10) };
  return { why: WHY[rc] || `rc ${rc}` };
}

// carried (#3207): a new file's baseline from the move-source pool, { units (null: unavailable),
// lines, consume(measure, n), dropUnits() }. units and lines measure the same moved content, so a
// file the pool lets through is charged on both.
function caseAddition(head, file, match, carried) {
  const m = R.match(match);
  if (!m) return null;
  if (!head && carried) return carriedAddition(m.entry, file, match, carried);
  let hOk = false;
  let hCount = 0;
  let why = "";
  if (!head) hOk = true;
  else {
    const h = unitCount(m.entry, head);
    if (h.why === undefined) {
      hCount = h.count;
      hOk = true;
    } else why = h.why;
  }
  const w = unitCount(m.entry, file);
  if (w.why !== undefined) {
    why = w.why;
    hOk = false;
  }
  let basis;
  if (hOk) {
    if (!(w.count > hCount)) return null;
    basis = `case units ${hCount} -> ${w.count}`;
  } else {
    const hLines = head ? codeLines(head, match) : 0;
    const wLines = codeLines(file, match);
    if (!(wLines > hLines)) return null;
    if (addedOnlyData(m.entry, file, head ? [head] : []) === true) return null;
    basis = `case count unavailable: ${why}; code lines ${hLines} -> ${wLines}`;
  }
  return addedLine(m.entry, match, basis);
}

function carriedAddition(entry, file, match, carried) {
  const w = unitCount(entry, file);
  if (w.why === undefined && carried.units !== null && carried.units !== undefined) {
    if (w.count > carried.units) return addedLine(entry, match, `case units moved ${carried.units} -> ${w.count}`);
    carried.consume("units", w.count);
    carried.consume("lines", codeLines(file, match));
    return null;
  }
  // A data-only file passes without the pool too, so it is charged nothing.
  if (addedOnlyData(entry, file, []) === true) return null;
  const why = w.why !== undefined ? w.why : "no case unit in a move source";
  const wLines = codeLines(file, match);
  if (wLines > carried.lines) {
    return addedLine(entry, match, `case count unavailable: ${why}; code lines moved ${carried.lines} -> ${wLines}`);
  }
  carried.consume("lines", wLines);
  // Reaching here with a unit count means units was already unavailable.
  if (w.why !== undefined) carried.dropUnits();
  return null;
}

function addedLine(entry, match, basis) {
  const marker = R.fieldValue(entry, "diagnostics.markerName") || "case markers";
  return `HIGH: ${match}: case added to a test file without valid case markers (${basis}); add ${marker} to every case first, then each case's target is checked code=CASE_ADDED_WITHOUT_MARKERS`;
}

// caseAddition3way(file, match, h1, h2, base) — the merge form (#2812): existing =
// max(0, n(h1) + n(h2) - n(base)), n(no base) = 0; a line when the staged count exceeds it. Every
// version is counted in case units, or all in code lines when any one cannot be (units never mix).
function caseAddition3way(file, match, h1, h2, base) {
  const m = R.match(match);
  if (!m) return null;
  const versions = [file, h1, h2, ...(base ? [base] : [])];
  let label = "case units";
  let n = [];
  for (const f of versions) {
    const u = unitCount(m.entry, f);
    if (u.why !== undefined) {
      label = `case count unavailable: ${u.why}; code lines`;
      n = versions.map((v) => codeLines(v, match));
      break;
    }
    n.push(u.count);
  }
  const existing = Math.max(0, n[1] + n[2] - (base ? n[3] : 0));
  if (!(n[0] > existing)) return null;
  if (label !== "case units" && addedOnlyData(m.entry, file, versions.slice(1)) === true) return null;
  return addedLine(m.entry, match, `${label} H+M−B = ${existing} -> ${n[0]}`);
}

module.exports = { caseAddition, caseAddition3way, codeLines, unitCount };

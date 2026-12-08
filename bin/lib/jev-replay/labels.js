"use strict";
// bin/lib/jev-replay/labels.js — the replay label file (#2985 D7): one row per input, in either form.
// Plain: `ticket | session | stage | label | reason`; the reason may itself hold `|`. Headings, prose
// and blank lines are skipped; any other line with a `|` must carry all five fields.
// Markdown (#2720): consecutive `|`-led lines form one table. Only a table whose header starts
// ticket | session | stage | label (any case) and is followed by a separator row holds labels; its
// reason is cell 5 and later columns (e.g. input sha256) are ignored. Every other table is skipped.

const LABELS = Object.freeze(["skip-right", "skip-wrong", "undecidable"]);
// Mode complexity (#2720 D4): whether the input needs S2-architecture.
const COMPLEXITY_LABELS = Object.freeze(["s2-needed", "s2-not-needed", "undecidable"]);
const FIELDS = 5;
const HEADER = ["ticket", "session", "stage", "label"];

function checkRow(lineNo, parts, allowed) {
  const [ticket, session, stage, label, reason] = parts;
  if (!ticket || !session || !stage) throw new Error(`labels line ${lineNo}: empty ticket, session or stage`);
  if (!allowed.includes(label)) throw new Error(`labels line ${lineNo}: unknown label "${label}"`);
  return { ticket, session, stage, label, reason };
}

function plainRow(line, lineNo, allowed) {
  const parts = [];
  let rest = line;
  for (let k = 0; k < FIELDS - 1; k++) {
    const at = rest.indexOf("|");
    if (at < 0) throw new Error(`labels line ${lineNo}: expected ${FIELDS} fields`);
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at + 1);
  }
  parts.push(rest.trim());
  return checkRow(lineNo, parts, allowed);
}

// `| a | b |` -> ["a", "b"]: one leading and one trailing `|` are stripped.
function cells(line) {
  let body = line.slice(1);
  if (body.endsWith("|")) body = body.slice(0, -1);
  return body.split("|").map((c) => c.trim());
}

const isSeparator = (cs) => cs.length > 0 && cs.every((c) => /^:?-+:?$/.test(c));
const isLabelHeader = (cs) => HEADER.every((h, k) => (cs[k] || "").toLowerCase() === h);

// table: [{lineNo, cs}] of consecutive `|`-led lines; returns its label rows, [] for any other table.
function tableRows(table, allowed) {
  if (table.length < 2 || !isLabelHeader(table[0].cs) || !isSeparator(table[1].cs)) return [];
  return table.slice(2).filter((r) => !isSeparator(r.cs)).map(({ lineNo, cs }) => {
    if (cs.length < FIELDS) throw new Error(`labels line ${lineNo}: expected ${FIELDS} cells`);
    return checkRow(lineNo, cs.slice(0, FIELDS), allowed);
  });
}

// parseLabels(text, allowed) -> [{ticket, session, stage, label, reason}]; throws on a malformed row.
function parseLabels(text, allowed = LABELS) {
  const rows = [];
  let table = [];
  const flush = () => { rows.push(...tableRows(table, allowed)); table = []; };
  String(text || "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith("|")) { table.push({ lineNo: i + 1, cs: cells(line) }); return; }
    flush();
    if (line === "" || line.startsWith("#") || !line.includes("|")) return;
    rows.push(plainRow(line, i + 1, allowed));
  });
  flush();
  return rows;
}

// The label of each (ticket, stage); the first row wins.
function labelIndex(rows) {
  const idx = new Map();
  for (const r of rows) {
    const k = `${r.ticket}\u0000${r.stage}`;
    if (!idx.has(k)) idx.set(k, r);
  }
  return {
    get: (ticket, stage) => idx.get(`${ticket}\u0000${stage}`) || null,
  };
}

module.exports = { LABELS, COMPLEXITY_LABELS, parseLabels, labelIndex };

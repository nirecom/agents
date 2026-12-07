"use strict";
// bin/lib/jev-replay/labels.js — the replay label file (#2985 D7): one row per input,
// `ticket | session | stage | label | reason`. Headings, prose and blank lines are skipped; a
// line with a `|` is a row and must carry all five fields. The reason may itself hold `|`.

const LABELS = Object.freeze(["skip-right", "skip-wrong", "undecidable"]);
const FIELDS = 5;

// parseLabels(text) -> [{ticket, session, stage, label, reason}]; throws on a malformed row.
function parseLabels(text) {
  const rows = [];
  const lines = String(text || "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || !line.includes("|")) return;
    const parts = [];
    let rest = line;
    for (let k = 0; k < FIELDS - 1; k++) {
      const at = rest.indexOf("|");
      if (at < 0) throw new Error(`labels line ${i + 1}: expected ${FIELDS} fields`);
      parts.push(rest.slice(0, at).trim());
      rest = rest.slice(at + 1);
    }
    parts.push(rest.trim());
    const [ticket, session, stage, label, reason] = parts;
    if (!ticket || !session || !stage) throw new Error(`labels line ${i + 1}: empty ticket, session or stage`);
    if (!LABELS.includes(label)) throw new Error(`labels line ${i + 1}: unknown label "${label}"`);
    rows.push({ ticket, session, stage, label, reason });
  });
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

module.exports = { LABELS, parseLabels, labelIndex };

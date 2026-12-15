"use strict";
// Pure classification of the review-tests gate inputs (#3275). A row is a settled HIGH only when
// its columns alone decide it; a row that needs the append-vs-new criteria goes back as a judge
// row with a pointer to them — the criteria themselves are never restated here.

const POINTER = "skills/_shared/test-design/append-vs-new.md";
const NONE = "-";

// splitList(field) -> elements of a find-tests-for-source.sh list column: `,` separates
// elements, `\,` separates the parts inside one element.
function splitList(field) {
  if (!field || field === NONE) return [];
  return field.split(/(?<!\\),/).map((e) => e.split("\\,"));
}

const extOf = (p) => {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(p || ""));
  return m ? m[1].toLowerCase() : "";
};

// tierOf(timeField, path) -> the `path:tier:basis:samples` tier of that path, or "" when absent.
function tierOf(timeField, p) {
  for (const [entry] of splitList(timeField)) {
    const parts = entry.split(":");
    if (parts.length >= 4 && parts.slice(0, -3).join(":") === p) return parts[parts.length - 3];
  }
  return "";
}

const COLS = ["query", "verdict", "reason", "target", "target_lines", "candidates", "viable", "excluded", "languages", "shapes", "time"];

function parseRow(line) {
  const f = line.split("\t");
  const r = {};
  COLS.forEach((c, i) => { r[c] = f[i] === undefined ? NONE : f[i]; });
  return r;
}

// classifyAppendRows(tsv, {tagsOf}) -> {high, judge} over --test-file --with-language --with-time rows.
// The gap predicate reads the `viable` column only; the `verdict` column never decides a gap.
function classifyAppendRows(tsv, opts) {
  const tagsOf = (opts && opts.tagsOf) || (() => "");
  const high = [];
  const judge = [];
  for (const line of String(tsv || "").replace(/\r/g, "").split("\n")) {
    if (!line.trim()) continue;
    const r = parseRow(line);
    const flag = (list, kind) => list.push(list === judge ? { kind, query: r.query, row: line, pointer: POINTER } : { kind, query: r.query, row: line });
    if (r.reason.startsWith("unsupported-language:")) { flag(judge, "unsupported-language"); continue; }
    const viable = splitList(r.viable).map((e) => e[0]);
    if (viable.length > 0) {
      // A dup-group-keep tag never waives a viable candidate: the same row disproves it.
      const same = viable.filter((p) => extOf(p) === extOf(r.query));
      if (same.length === 0) flag(judge, "language-differs");
      else if (same.every((p) => tierOf(r.time, p) === "?")) flag(judge, "time-unverifiable");
      else flag(high, "missed-append-target");
      continue;
    }
    if (!/(^|[\s,])dup-group-keep:/.test(String(tagsOf(r.query) || ""))) continue;
    // excluded `-`: no append candidate ever existed, so nothing backs the tag.
    if (r.excluded === NONE) flag(high, "unvalidated-dup-group-keep");
    else flag(judge, "dup-group-keep");
  }
  return { high, judge };
}

// classifyHeavy(text) -> {high, advisory, notes} over check-heavy-tests.sh output.
function classifyHeavy(text) {
  const out = { high: [], advisory: [], notes: [] };
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    if (line.startsWith("HEAVY-SKIP:")) out.notes.push(line);
    if (!line.startsWith("HEAVY:")) continue;
    const hard = /\btier=HARD\b/.test(line);
    if (hard && !/\bshrinks=yes\b/.test(line)) out.high.push({ kind: "heavy-hard", row: line });
    else out.advisory.push({ kind: hard ? "heavy-hard-shrinks" : "heavy-warn", row: line });
  }
  return out;
}

// classifyCoverage(text) -> {high} over `test-language-coverage --branch` rows; no-tests is never HIGH here.
function classifyCoverage(text) {
  const high = [];
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    const status = line.split("\t")[3];
    if (status === "uncovered-language" || status === "unsupported") high.push({ kind: "coverage-" + status, row: line });
  }
  return { high };
}

// classifyMarkers(text) -> {high} over check-case-markers.sh output.
function classifyMarkers(text) {
  const high = [];
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    if (line.startsWith("HIGH:")) high.push({ kind: "case-markers", row: line });
  }
  return { high };
}

module.exports = { POINTER, classifyAppendRows, classifyHeavy, classifyCoverage, classifyMarkers, splitList, tierOf };

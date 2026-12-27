"use strict";
// bin/lib/glossary-drift/scan.js — the drift findings of one text (findDrift: the prose layer and
// the identifier layer merged in line / column order) and of one loadStepInputs result.
// Matching rules SSOT: docs/architecture/claude-code/glossary-check.md#matching-rules.

const { normalizeTerm } = require("../../../hooks/lib/glossary-term");
const { extractLayers, blankTitleLines } = require("./extract");
const { indexTerms, termRecord } = require("./terms");
const { findVariants } = require("./match");

function driftWith(text, format, index) {
  const { prose, ident, commentLines, source } = extractLayers(text, format);
  return findVariants(prose, null, { index, commentLines, source })
    .concat(findVariants(ident, null, { index, layer: "ident" }))
    .sort((a, b) => a.line - b.line || a.col - b.col);
}

// findDrift(text, format, terms) -> [{ term, variant, line }]; format: "markdown" | "code".
function findDrift(text, format, terms) {
  return driftWith(text, format, indexTerms(terms)).map(({ term, variant, line }) => ({ term, variant, line }));
}

// scanStageInputs(inputs) -> [{ term, norm, variant, path, line, where }] over the artifact files
// of one loadStepInputs result; a file's lineMap maps a range line back to its file line, and a
// file's changedLines (staged files, #2770) keeps only the hits on those file lines; a file's
// skipTitles (plan artifacts, #3169) leaves its title lines out of the scan. A
// term an intent row deletes is no canonical term, even while the glossary file still lists it;
// an add / redefine row of the same term (a category move) keeps it. A delete row matches its own
// spelling only (case-insensitive), so deleting "workflows" leaves a distinct "workflow" heading.
// Term records: a V3 row (its Identifier cell is an array) replaces the Identifier spellings of the
// glossary record of the same term; a V1 / V2 row declares nothing. Short forms are never matched.
const spellingKey = (s) => String(s == null ? "" : s).trim().toLowerCase();
const declares = (r) => Array.isArray(r.identifiers);
const fieldsOfRow = (r) => ({ identifiers: Array.isArray(r.identifiers) ? r.identifiers : [] });
function scanStageInputs(inputs) {
  const rows = (inputs && inputs.intentRows && inputs.intentRows.rows) || [];
  const kept = rows.filter((r) => r.operation !== "delete");
  const keptKeys = new Set(kept.map((r) => spellingKey(r.term)));
  const deleted = new Set(rows.filter((r) => r.operation === "delete").map((r) => spellingKey(r.term))
    .filter((k) => !keptKeys.has(k)));
  const v3 = new Map(kept.filter(declares).map((r) => [String(r.term).trim(), fieldsOfRow(r)]));
  const glossaryRecords = ((inputs && inputs.glossary && inputs.glossary.terms) || []).map(termRecord)
    .map((rec) => (v3.has(rec.term) ? Object.assign({ term: rec.term }, v3.get(rec.term)) : rec));
  const terms = glossaryRecords
    .concat(kept.map((r) => Object.assign({ term: r.term }, fieldsOfRow(r))))
    .filter((t) => !deleted.has(spellingKey(t.term)));
  const index = indexTerms(terms);
  const hits = [];
  for (const file of (inputs && inputs.artifact && inputs.artifact.files) || []) {
    if (typeof file.text !== "string" || file.text === "") continue;
    const only = Array.isArray(file.changedLines) ? new Set(file.changedLines) : null;
    const text = file.skipTitles === true ? blankTitleLines(file.text) : file.text;
    for (const v of driftWith(text, file.kind, index)) {
      const line = Array.isArray(file.lineMap) && file.lineMap[v.line - 1] ? file.lineMap[v.line - 1] : v.line;
      if (only && !only.has(line)) continue;
      hits.push({ term: v.term, norm: normalizeTerm(v.term), variant: v.variant, path: file.path, line, where: `${file.path}:${line}` });
    }
  }
  return hits;
}

module.exports = { findDrift, scanStageInputs };

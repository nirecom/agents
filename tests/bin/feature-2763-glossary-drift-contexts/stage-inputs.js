"use strict";
// lang-check: ignore — the Japanese lines of USE_TEXT are test data.
// stage-inputs-intent-fields part of tests/bin/feature-2763-glossary-drift-contexts.js (#2763 S3-5).
// Holds no case markers; the entrypoint wraps run() / runIdentifierUse() in one each.
// scanStageInputs builds term records from the intent rows: a V3 row's fields replace the glossary
// record's fields of the same term, and a delete row is decided by record.term.
// Rows: [name, glossaryTerms, intentRows, [[term, variant]]], over two code comment lines.

const ADH = "allow-deny hook";
// #3169: a whole lower-case kebab token is excluded whether declared or not, so the declared
// spelling under test is a capitalised one, which only its declaration leaves alone.
const DECL = "Allow-Deny-Hook";
// Line 3 drifts whenever the term is live, so a record the scan silently drops cannot pass a row.
const TEXT = `"use strict";\n// a mid-line ${DECL} here\n// the Allow-deny hook here\nmodule.exports = 1;\n`;
const LIVE = [ADH, "Allow-deny hook"];
const rec = (identifiers) => ({ term: ADH, identifiers });
const row = (operation, identifiers, shortForms) => (identifiers === undefined
  ? { term: ADH, category: "internal", operation, definition: "A hook." }
  : { term: ADH, category: "internal", operation, definition: operation === "delete" ? "" : "A hook.", identifiers, shortForms: shortForms || [] });

const ROWS = [
  ["string term, nothing declared (baseline)", [ADH], [], [[ADH, DECL], LIVE]],
  ["glossary Identifier declared, no intent row (control)", [rec([DECL])], [], [LIVE]],
  ["V3 row with an empty Identifier replaces the glossary field", [rec([DECL])], [row("redefine", [])], [[ADH, DECL], LIVE]],
  ["V3 row declares an Identifier the glossary lacks", [rec([])], [row("redefine", [DECL])], [LIVE]],
  ["V2 row leaves the glossary field in place", [rec([DECL])], [row("redefine")], [LIVE]],
  ["V3 delete row removes a term held as a record", [rec([DECL]), "workflow step"], [row("delete", [])], []],
  // Short forms never reach the drift index: a V3 row's Short forms change no finding.
  ["V3 row with Short forms matches like the row without them", [rec([])], [row("redefine", [DECL], ["hook"])], [LIVE]],
];

function run(F) {
  const drift = F.mod("bin/lib/glossary-drift.js");
  if (!drift) return;
  if (!F.check("bin/lib/glossary-drift.js exports scanStageInputs", typeof drift.scanStageInputs === "function",
    Object.keys(drift).join(","))) return;
  for (const [name, terms, rows, want] of ROWS) {
    let got;
    try {
      got = drift.scanStageInputs({
        glossary: { terms },
        intentRows: { rows },
        artifact: { files: [{ path: "tests/x.js", kind: "code", text: TEXT }] },
      }).map((h) => [h.term, h.variant]);
    } catch (e) {
      got = `threw ${e && e.message}`;
    }
    F.check(`scanStageInputs ${name}: -> ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
}

// #2763: identifier uses in a markdown artifact, with the terms on the intent add rows only.
const USE_TEXT = [
  "出口、review-round store の lock", "", "(recipient pml2 だけ)", "", "pml2 に昇格する", "",
  "名前 | 判定", "--- | ---", "手動 | pml2", "",
].join("\n");
const addRow = (term) => ({ term, category: "internal", operation: "add", definition: "A term.", identifiers: [], shortForms: [] });
const USE_WANT = [["PML2", "pml2", 5], ["PML2", "pml2", 9]];

function runIdentifierUse(F) {
  const drift = F.mod("bin/lib/glossary-drift.js");
  if (!drift) return;
  let got;
  try {
    got = drift.scanStageInputs({
      glossary: { terms: [] },
      intentRows: { rows: ["review round store", "PML2"].map(addRow) },
      artifact: { files: [{ path: "outline.md", kind: "markdown", text: USE_TEXT }] },
    }).map((h) => [h.term, h.variant, h.line]);
  } catch (e) {
    got = `threw ${e && e.message}`;
  }
  F.check(`scanStageInputs identifier uses in markdown: -> ${JSON.stringify(USE_WANT)}`,
    JSON.stringify(got) === JSON.stringify(USE_WANT), JSON.stringify(got));
}

module.exports = { run, runIdentifierUse };

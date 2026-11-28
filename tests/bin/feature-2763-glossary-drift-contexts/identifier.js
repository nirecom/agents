"use strict";
// identifier-context-table part of tests/bin/feature-2763-glossary-drift-contexts.js (#2763).
// Holds no case markers; the entrypoint wraps run() / runSingular() in one each.
// Rows: [name, format, text, [[term, variant]]], asserted through findDrift(text, format, terms).
// Every drifted spelling sits in a string literal (comments are scanned at commit).

const TERMS = ["AGENTS_MAIN_ROOT", "WORKTREE_NOTES", "WF-CODE", "RTK", "Jev", "PM type", "detail", "intent",
  "outline", "allow-deny hook", "confirm gate", "workflow step"];
const ROOT_ID = "AGENTS_MAIN_ROOT";
const LONG_ID = "FOO_NOTE_TASK_ITEM_DIR";
const LONG_PLURAL = "FOO_NOTES_TASKS_ITEMS_DIR";
const LONG_SPLIT = "foo notes tasks items dir";
const LONG_LINE = Array.from({ length: 300 }, (_, i) => `alpha${i % 7} beta gamma`).join(" ");
const code = (comment) => `"use strict";\n${comment}\nmodule.exports = 1;\n`;

const ROWS = [
  ["exact identifier spelling (control)", "markdown", "set AGENTS_MAIN_ROOT here", []],
  ["exact identifier spelling in a code span (control)", "markdown", "set `AGENTS_MAIN_ROOT` here", []],
  ["word-form drift in a code span", "markdown", "set `AGENT_MAIN_ROOT` here", [[ROOT_ID, "AGENT_MAIN_ROOT"]]],
  ["word-form drift without backticks", "markdown", "set AGENT_MAIN_ROOT here", [[ROOT_ID, "AGENT_MAIN_ROOT"]]],
  ["singular of a plural identifier term", "markdown", "set WORKTREE_NOTE here", [["WORKTREE_NOTES", "WORKTREE_NOTE"]]],
  ["lower-case payload key in a code span (naming convention)", "markdown", "the `agents_main_root` payload key", []],
  ["merged capitals (naming convention)", "markdown", "set AGENTSMAINROOT here", []],
  ["mixed underscore and hyphen (naming convention)", "markdown", "set AGENTS_MAIN-ROOT here", []],
  ["space-split inside a code span", "markdown", "set `agents main root` here", [[ROOT_ID, "agents main root"]]],
  ["space-split run of capital words", "markdown", "set AGENTS MAIN ROOT here", [[ROOT_ID, "AGENTS MAIN ROOT"]]],
  ["lower-case value in a code span", "markdown", "the `wf-code` value", []],
  ["lower-case binary name in a code span", "markdown", "the `rtk` binary", []],
  ["brace expansion in a code span", "markdown", "the `CONFIRM_{INTENT,OUTLINE,DETAIL}` gates", []],
  ["brace expansion without backticks", "markdown", "the CONFIRM_{INTENT,OUTLINE,DETAIL} gates", []],
  ["leading brace expansion", "markdown", "emit {RESEARCH,OUTLINE,DETAIL,WRITE_TESTS}_NOT_NEEDED here", []],
  ["lower-case brace expansion", "markdown", "the confirm_{intent,outline} keys", []],
  ["sentinel name", "markdown", "emit WORKFLOW_DETAIL_NOT_NEEDED here", []],
  ["assignment value", "markdown", "used only when JEV=on", []],
  ["single capital word of a lower-case term", "markdown", "the OUTLINE stage", []],
  ["dollar variable", "markdown", "read $outlines here", []],
  ["capital words split at the wrong separator", "markdown", "the WF CODE value", [["WF-CODE", "WF CODE"]]],
  ["capital-led term hyphenated", "markdown", "the PM-type here", [["PM type", "PM-type"]]],
  ["camelCase (not a variant)", "markdown", "set agentsMainRoot here", []],
  // #3169: the Tags values carry capitals; whole lower-case kebab tokens would pass without the Tags rule.
  ["Tags line in a code comment", "code", code("// Tags: TL2, Allow-Deny-Hook, Confirm-Gate"), []],
  ["Tags line in markdown", "markdown", "# Tags: allow-deny-hook", []],
  // #3169: a whole lower-case kebab token is left out of the prose scan, so the control is a capitalised one.
  ["mid-line hyphenated capitals in a code comment (control)", "code", code("// a mid-line Allow-Deny-Hook here"), [["allow-deny hook", "Allow-Deny-Hook"]]],
  ["code comment: lower-case acronym", "code", code("// pipe the output through rtk here"), []],
  // #3169: glued to a possessive, so the acronym rule, not the kebab-token exclusion, decides it.
  ["code comment: lower-case acronym, same separator", "code", code("// set the wf-code's value"), []],
  ["code comment: identifier word-form drift", "code", code("// set AGENT_MAIN_ROOT first"), [[ROOT_ID, "AGENT_MAIN_ROOT"]]],
  ["code comment: space-split identifier", "code", code("// the agents main root here"), [[ROOT_ID, "agents main root"]]],
  ["code comment: mid-sentence case of a lower-case term", "code", code("// the Workflow Step here"), [["workflow step", "Workflow Step"]]],
  ["code comment: acronym not all lower case", "code", code("// the Rtk binary"), [["RTK", "Rtk"]]],
  ["code comment: acronym with another separator", "code", code("// the wf code value"), [["WF-CODE", "wf code"]]],
  ["code comment: exact lower-case term (control)", "code", code("// the outline here"), []],
  ["markdown: lower-case acronym stays drift", "markdown", "the rtk binary", [["RTK", "rtk"]]],
  ["empty text", "markdown", "", []],
  ["prose finding before a code-span finding", "markdown", "set AGENT_MAIN_ROOT and `WORKTREE_NOTE` here",
    [[ROOT_ID, "AGENT_MAIN_ROOT"], ["WORKTREE_NOTES", "WORKTREE_NOTE"]]],
  ["code-span finding before a prose finding", "markdown", "set `WORKTREE_NOTE` and AGENT_MAIN_ROOT here",
    [["WORKTREE_NOTES", "WORKTREE_NOTE"], [ROOT_ID, "AGENT_MAIN_ROOT"]]],
  ["findings in line order", "markdown", "first `WORKTREE_NOTE` here\nthen AGENT_MAIN_ROOT here",
    [["WORKTREE_NOTES", "WORKTREE_NOTE"], [ROOT_ID, "AGENT_MAIN_ROOT"]]],
  // Plan S5-1/S5-4: only "_" terms enter identifierSpellings, so a code span never matches a plain term.
  ["plain term hyphenated in a code span", "markdown", "the `confirm-gate` value", []],
  // #3169: the prose side of the pair now matches the code span — a whole lower-case kebab token is excluded.
  ["plain term hyphenated in prose (symmetric pair)", "markdown", "the confirm-gate value", []],
  // Edge cases, following the null-to-empty and de-duplication behavior of the current findVariants.
  ["null text", "markdown", null, []],
  ["undefined text", "markdown", undefined, []],
  ["empty terms", "markdown", "set AGENT_MAIN_ROOT and the confirm-gate here", [], []],
  ["duplicate terms report once", "markdown", "the Confirm-Gate value", [["confirm gate", "Confirm-Gate"]],
    ["confirm gate", "confirm gate"]],
  // Plan S3-1: the kept code-span content gets the same sentinel, link, autolink and path blanking.
  ["code span: path with a directory", "markdown", "see `hooks/AGENT_MAIN_ROOT.js` here", []],
  ["code span: file name with an extension", "markdown", "see `AGENT_MAIN_ROOT.json` here", []],
  ["code span: sentinel", "markdown", "emit `<<AGENT_MAIN_ROOT: reason>>` here", []],
  ["code span: autolink", "markdown", "see `<https://example.com/AGENT_MAIN_ROOT>` here", []],
  ["code span: link target", "markdown", "see `[x](AGENT_MAIN_ROOT)` here", []],
  ["code span: bare word-form drift (control)", "markdown", "`see AGENT_MAIN_ROOT here`", [[ROOT_ID, "AGENT_MAIN_ROOT"]]],
  // Plan S5-6 window cap: the fictional term is the longest one, so its raw key sets maxLen alone.
  ["window cap: every identifier word pluralized", "markdown", `set ${LONG_PLURAL} here`, [[LONG_ID, LONG_PLURAL]], [LONG_ID]],
  ["window cap: space-split with every word pluralized", "markdown", `set \`${LONG_SPLIT}\` here`, [[LONG_ID, LONG_SPLIT]], [LONG_ID]],
  ["window cap: long unrelated line", "markdown", LONG_LINE, []],
];

// The findDrift export, or null with the red reason logged.
function findDriftOf(F) {
  const drift = F.mod("bin/lib/glossary-drift.js");
  if (!drift) return null;
  if (typeof drift.findDrift !== "function") {
    F.check("bin/lib/glossary-drift.js exports findDrift", false, Object.keys(drift).join(","));
    return null;
  }
  return drift.findDrift;
}

// rows: [name, format, text, want] or [name, format, text, want, terms].
function runTable(F, label, rows, defaultTerms) {
  const findDrift = findDriftOf(F);
  if (!findDrift) return;
  for (const [name, format, text, want, terms] of rows) {
    let got;
    try {
      got = (findDrift(text, format, terms || defaultTerms) || []).map((h) => [h.term, h.variant]);
    } catch (e) {
      got = `threw ${e && e.message}`;
    }
    F.check(`${label} ${name}: ${JSON.stringify(text)} -> ${JSON.stringify(want)}`,
      JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
}

function run(F) {
  runTable(F, "identifier", ROWS, TERMS);
}

// Plan S4-1 / S3-6: declared Identifier spellings, passed as term records { term, identifiers }.
// Only the literal declared spelling is excluded; every other spelling stays drift.
const FB = "fizz-buzz gate";
const REC = { term: FB, identifiers: ["fizz-buzz-gate"] };
const ALLOW = { term: "allow-deny hook", identifiers: ["allow-deny-hook", "allow_deny_hook"] };
const ROOTS = [{ term: ROOT_ID, identifiers: [] }, { term: "TARGET_MAIN_ROOT", identifiers: [] }];
// #3169: a whole lower-case kebab token is excluded declared or not, so the rows that prove the
// declaration excludes a spelling declare a capitalised one, which drifts when undeclared.
const CAPS = "Fizz-Buzz-Gate";
const REC_CAPS = { term: FB, identifiers: [CAPS] };
const ALLOW_CAPS = { term: "allow-deny hook", identifiers: ["Allow-Deny-Hook", "allow_deny_hook"] };
const DECLARED_ROWS = [
  ["declared hyphenated capitals mid-line in a code comment", "code", code(`// a mid-line ${CAPS} here`), [], [REC_CAPS]],
  ["undeclared hyphenated capitals mid-line in markdown prose (control)", "markdown", `a mid-line ${CAPS} here`, [[FB, CAPS]], [FB]],
  ["declared hyphenated capitals mid-line in markdown prose", "markdown", `a mid-line ${CAPS} here`, [], [REC_CAPS]],
  ["declared hyphenated capitals with another term inside it", "code", code(`// a mid-line ${CAPS} here`), [], [REC_CAPS, "buzz gate"]],
  // #3169: an undeclared whole lower-case kebab token is excluded too, so the declaration no longer decides it.
  ["undeclared kebab with another term inside it", "code", code("// a mid-line fizz-buzz-gate here"),
    [], [FB, "buzz gate"]],
  ["undeclared hyphenated capitals with another term inside it (control)", "code", code("// a mid-line Fizz-Buzz-Gate here"),
    [[FB, "Fizz-Buzz-Gate"]], [FB, "buzz gate"]],
  ["L42 sentence with allow-deny-hook declared", "code", code("// a mid-line allow-deny-hook here"), [], [ALLOW]],
  ["two declared spellings sharing one key", "code", code("// a mid-line Allow-Deny-Hook and allow_deny_hook here"), [], [ALLOW_CAPS]],
  ["two declared spellings sharing one key in prose", "markdown", "set allow_deny_hook and Allow-Deny-Hook here", [], [ALLOW_CAPS]],
  ["snake form of a declared spelling stays drift", "markdown", "the fizz_buzz_gate here", [[FB, "fizz_buzz_gate"]], [REC]],
  ["all-caps form of a declared spelling stays drift", "markdown", "the `FIZZ-BUZZ-GATE` here", [[FB, "FIZZ-BUZZ-GATE"]], [REC]],
  // #3169: the lower-case plural is itself a whole kebab token, so it is excluded; capitals stay drift.
  ["plural of a declared spelling is a kebab token", "markdown", "the fizz-buzz-gates here", [], [REC]],
  ["capitalised plural of a declared spelling stays drift", "markdown", "the Fizz-Buzz-Gates here", [[FB, "Fizz-Buzz-Gates"]], [REC]],
  ["space-split declared spelling stays drift", "markdown", "the fizz buzz gate here", [[FB, "fizz buzz gate"]], [REC]],
  ["lower-case word split in a code comment stays drift", "code", code("// the fizz buzz gate here"), [[FB, "fizz buzz gate"]], [REC]],
  // declaredRanges boundary (S3-2): only a whole-token occurrence is a declared range. The extra
  // term is the kebab token itself: a wrongly marked partial occurrence would hide its drift.
  // #3169: the glued word char is a capital, so the token is not an excluded lower-case kebab token.
  ["declared spelling preceded by a word char is not a declared range", "code", code("// a mid-line Xfizz-buzz-gate here"),
    [["xfizz buzz gate", "Xfizz-buzz-gate"]], [REC, "xfizz buzz gate"]],
  ["declared spelling followed by a word char is not a declared range", "code", code("// a mid-line fizz-buzz-gateX here"),
    [["fizz buzz gatex", "fizz-buzz-gateX"]], [REC, "fizz buzz gatex"]],
  ["no declaration: preceded by a word char (control)", "code", code("// a mid-line Xfizz-buzz-gate here"),
    [["xfizz buzz gate", "Xfizz-buzz-gate"]], ["xfizz buzz gate"]],
  ["no declaration: followed by a word char (control)", "code", code("// a mid-line fizz-buzz-gateX here"),
    [["fizz buzz gatex", "fizz-buzz-gateX"]], ["fizz buzz gatex"]],
  // S3-1 termRecord: records (and a plain string) of one term are merged, so every declared spelling counts.
  ["same term in two records: both declared spellings are excluded", "code",
    code(`// a mid-line ${CAPS} and fizz_buzz_gate here`), [],
    [REC_CAPS, { term: FB, identifiers: ["fizz_buzz_gate"] }]],
  ["same term as a string then a record: the record's spelling is excluded", "code",
    code(`// a mid-line ${CAPS} here`), [], [FB, REC_CAPS]],
  ["same term as a record then a string: the record's spelling is excluded", "code",
    code(`// a mid-line ${CAPS} here`), [], [REC_CAPS, FB]],
  ["identifier records: space-split drift is reported per term", "markdown", "set agents main root and TARGET MAIN ROOT here",
    [[ROOT_ID, "agents main root"], ["TARGET_MAIN_ROOT", "TARGET MAIN ROOT"]], ROOTS],
  // #3169: a lower-case hyphen split is a whole kebab token, left out of the prose scan for every term.
  ["identifier records: hyphen-split kebab token is excluded", "markdown", "set agents-main-root and target-main-root here",
    [], ROOTS],
];

// The index keeps both declared spellings that share the raw key allowdenyhook (S3-1 addTo key).
function runDeclaredIndex(F) {
  const terms = F.mod("bin/lib/glossary-drift/terms.js");
  if (!terms) return;
  if (!F.check("bin/lib/glossary-drift/terms.js exports indexTerms", typeof terms.indexTerms === "function",
    Object.keys(terms).join(","))) return;
  let index;
  try {
    index = terms.indexTerms([ALLOW]);
  } catch (e) {
    F.check("indexTerms accepts a term record", false, `threw ${e && e.message}`);
    return;
  }
  const entry = index.identRaw && index.identRaw.get("allowdenyhook");
  const cands = entry ? entry.candidates.filter((c) => c.declared === true) : [];
  const spellings = cands.map((c) => c.spelling).sort();
  F.check("indexTerms keeps both declared spellings under one raw key",
    JSON.stringify(spellings) === JSON.stringify(["allow-deny-hook", "allow_deny_hook"]), JSON.stringify(spellings));
  F.check("indexTerms declared candidates belong to the owning term",
    cands.length > 0 && cands.every((c) => c.term === "allow-deny hook"), JSON.stringify(cands.map((c) => c.term)));
  const declared = Array.isArray(index.declared) ? [...index.declared].sort() : index.declared;
  F.check("indexTerms lists the declared spellings in index.declared",
    JSON.stringify(declared) === JSON.stringify(["allow-deny-hook", "allow_deny_hook"]), JSON.stringify(declared));
}

function runDeclared(F) {
  runTable(F, "declared", DECLARED_ROWS, []);
  runDeclaredIndex(F);
}

const SINGULAR_ROWS = [
  ["regular plural", "notes", "note"],
  ["-ies plural", "entries", "entry"],
  ["-es after sh", "pushes", "push"],
  ["-us singular kept", "status", "status"],
  ["-yses plural", "analyses", "analysis"],
  ["already singular", "root", "root"],
];
function runSingular(F) {
  const term = F.mod("hooks/lib/glossary-term.js");
  if (!term) return;
  if (!F.check("hooks/lib/glossary-term.js exports singular", typeof term.singular === "function", Object.keys(term).join(","))) return;
  for (const [name, word, want] of SINGULAR_ROWS) {
    F.check(`singular ${name}: ${word} -> ${want}`, term.singular(word) === want, term.singular(word));
  }
}

module.exports = { run, runDeclared, runSingular, runTable };

"use strict";
// lang-check: ignore — Japanese text is test data for the token boundary and the particles.
// identifier-use part of tests/bin/feature-2763-glossary-drift-contexts.js (#2763).
// Holds no case markers; the entrypoint wraps each run* in one.
// A prose hit is dropped only where the raw line shows the word is used as an identifier; every
// dropping row has a counterpart that must stay a finding.
// Rows: [name, format, text, [[term, variant]], terms]; line rows add the line: [term, variant, line].

const { runTable } = require("./identifier");

const J = ["Jev"];
const M = ["PML2"];
const K = ["RTK"];
const CG = ["confirm gate"];
const RR = ["review round"];
const RRS = ["review round store"];
const JC = ["Jev", "Jev classifier"];
const code = (comment) => `"use strict";\n${comment}\nmodule.exports = 1;\n`;
const md = (terms, want) => (text) => [text, "markdown", text, want, terms];
const inCode = (terms, want) => (text) => [text, "code", code(text), want, terms];

const JEV = [["Jev", "jev"]];
const PML2 = [["PML2", "pml2"]];

const EXAMPLES = [
  inCode(["same-content HEAD"], [])("// sameContentHead(cwd, oldSha, headSha, opts) -> {same, reason, detail}"),
  inCode(["QCD-KPI"], [])("// qcdKpi(level, opts) -> the QCD-KPI block"),
  ...[
    "// One run's verdict: {fields} for the row, or {failed: \"jev\" | \"llm\"}.",
    "// jev_p_s2, adopted_by (jev | llm | short-circuit-llm), s2,",
    "// jev: {status, http_status, probabilities, latency_ms, model, input_tokens, est_cost_usd}.",
  ].map(inCode(J, [])),
  ...["経路 (recipient pml2 だけ) で載せ", "自 record に pml2 がなければ PML1 と確定し"].map(md(M, [])),
  md(RR, [])("conventional audit の出口、review-rounds store の lock 下"),
];

const CASING_DROPPED = [
  md(RR, [])("決定 3 (review-rounds)、決定 13"),
  ...["confirmGateを呼ぶ", "a confirmGate's value"].map(md(CG, [])),
];
const CASING_KEPT = [
  ...["confirm-gateを確認する", "the confirm-gate's value"].map(md(CG, [["confirm gate", "confirm-gate"]])),
  md(CG, [["confirm gate", "Confirm-Gate"]])("、Confirm-Gate を"),
];

// Each edge character on either side of the kebab token, the far side being a Japanese letter.
// `{` and `}` are left out: a chunk holding one is an identifier chunk, never a prose finding.
const EDGES = [..." \"'()[]<>,;:!?.*~|、。「」『』（）・：；！？【】→"];
const EDGE_DROPPED = [
  ...EDGES.map((c) => `あ${c}confirm-gate、`),
  ...EDGES.map((c) => `、confirm-gate${c}あ`),
  "confirm-gate、次へ", "、confirm-gate",
].map(md(CG, [])).concat([md(RR, [])("「review-rounds」")]);

const QUOTED_DROPPED = [md(J, [])("'jev' を渡す"), inCode(J, [])("// 'jev' を渡す"), md(J, [])("| \"jev\" | 3 |")];

const KEY_DROPPED = [
  "jev: {status}", "jev: [a, b]", "jev: \"on\"", "jev: true", "jev: true。", "jev: null,", "(jev: 0.5)",
  "{ jev: 3, llm: 2 }", "jev: {", "jev: false", "jev: [", "jev: true;", "jev: 'on'", "jev: -1", "[jev: 3]", "{ jev: 3 }",
  "(jev: 0.5) を渡す", "jev: true.", "jev: true; llm: false",
  "jev: 1e-6", "jev: 2.5E+3", "{ jev: 3, \"retry count\": 2 }", "{ jev: 3, 'retry count': 2 }",
  "jev: true }", "jev: 3 },", "jev: 3 }]);",
  "{ jev: 3; }", "{ jev: 3, }", "{ jev: 3, } 次に進む", "jev: 3, }",
].map(md(J, []));
const KEY_KEPT = [
  "jev: 3, ) 判定をやり直す",
  "jev: 3 件の判定をやり直した", "jev: true なら進む", "jev: \"on\" と書く", "jev: [判定](x.md) を読む", "jev: {status} を見る",
  "jev: 3, then stop", "jev: true。次に進む", "jev: nullable な列", "jev: \"on と書く", "jev: 2026-12-26", "jev: 判定が遅い",
  // An unpaired `)` after the value is prose; the paired form is a dropping row above.
  "jev: 3) 判定をやり直す",
  "jev: 3; then stop", "jev: true; 次に進む",
  "jev: 1e-6x", "jev: 1e だけ", "jev: 3, \"on\" と書く", "jev: 3 } の後に続く文",
].map(md(J, JEV));

const OPTION_DROPPED = [
  "値は jev|llm である", "値は llm | jev | none", "llm | jev",
  "値は jev | `llm`", "値は jev | short-circuit-llm", "値は jev | \"llm\"", "値は jev | 'llm'", "値は jev | _none", "値は jev | -1",
  "値は `llm` | jev", "値は \"llm\" | jev", "値は 'llm' | jev",
].map(md(J, []));
const OPTION_KEPT = [
  "x || jev", "判定 | jev の列", "| llm | jev |", "jev || x", "値は jev | 判定", "> | llm | jev |",
].map(md(J, JEV)).concat([inCode(J, JEV)("// | llm | jev |")]);

const TABLE_LINES = [
  ["body row", "markdown", "a | b\n--- | ---\nllm | jev", [["Jev", "jev", 3]], J],
  ["header row", "markdown", "a | jev\n--- | ---\n1 | 2", [["Jev", "jev", 1]], J],
  ["body row in a quote", "markdown", "> a | b\n> --- | ---\n> llm | jev", [["Jev", "jev", 3]], J],
  ["header row in a quote", "markdown", "> a | jev\n> --- | ---\n> 1 | 2", [["Jev", "jev", 1]], J],
  ["body row in a code comment", "code", code("// a | b\n// --- | ---\n// llm | jev"), [["Jev", "jev", 4]], J],
  ["header row in a code comment", "code", code("// a | jev\n// --- | ---\n// 1 | 2"), [["Jev", "jev", 2]], J],
  ["a blank line ends the table", "markdown", "a | b\n--- | ---\njev | llm\n\nxx jev | llm", [["Jev", "jev", 3]], J],
  ["a heading right after the body ends the table", "markdown", "a | b\n--- | ---\njev | llm\n## 値は llm | jev", [["Jev", "jev", 3]], J],
];

const WORDS = ["key", "field", "value", "recipient", "record", "enum", "flag", "column", "property"];
const CONTAINER_DROPPED = WORDS.flatMap((w) => [
  `the ${w} pml2 here`, `the pml2 ${w} here`, `この ${w} に pml2 が`, `この ${w}の pml2 が`,
]).concat([
  "この recordにpml2 が", "この recordのpml2 が", "この record にpml2 が", "この record のpml2 が", "この recordに pml2 が", "この record の pml2 が",
]).map(md(M, []));
const CONTAINER_KEPT = [
  "the pml2 keys here", "the monkey pml2 here", "the sub-key pml2 here", "the pml2 key-value here", "pml2 の record を読む",
  "the keys pml2 here", "the Key pml2 here", "この record には pml2 が", "the key, pml2 here", "the pml2, key here",
].map(md(M, PML2));
// The one-word conditions hold only for a lower-case word whose term is one word with a capital.
const OTHER_WORD_KEPT = [
  md(K, [["RTK", "Rtk"]])("the key Rtk here"),
  md(CG, [["confirm gate", "confirmgate"]])("the key confirmgate here"),
  md(["WF-CODE"], [["WF-CODE", "wfcode"]])("the key wfcode here"),
];

const BARE_KEPT = [
  md(J, JEV)("jev の判定結果を確認する"),
  md(K, [["RTK", "rtk"]])("the rtk binary"),
  md(M, PML2)("pml2 に昇格する"),
  md(J, JEV)("結果は jev、次は人"),
  md(J, JEV)("\"jev' here"),
  inCode(K, [["RTK", "Rtk"]])("// Rtk runs"),
];
const ACCEPTED_MISSES = [md(CG, [])("、confirm-gate を"), md(J, [])("The \"jev\" classifier")];

const MULTI_DROPPED = [
  ...["出口、review-round store の lock", "出口、review-round stores の lock"].map(md(RRS, [])),
  md(JC, [])("the key jev classifier here"),
  // Blanking the dropped word would join its neighbours into a new finding.
  md(["Jev", "enum-value"], [])("enum jev value"),
];
const CAPITAL_STORE = "出口、review-round Store の lock";
const MULTI_KEPT = [
  md(RRS, [["review round store", "review-round Store"]])(CAPITAL_STORE),
  md(["review-round store"], [["review-round store", "review-round Store"]])(CAPITAL_STORE),
  md(["store review round"], [["store review round", "store review-round"]])("store review-roundを"),
  md(JC, [["Jev classifier", "jev Classifier"]])("the key jev Classifier here"),
  md(JC, [["Jev", "jev"], ["Jev classifier", "jev classifier"]])("the jev classifier here"),
  // The code span is blanked in the hit, so the hit and the raw line differ: no judgement, it stays.
  md(RRS, [["review round store", `review-round${" ".repeat(5)}store`]])("出口、review-round `x` store の lock"),
];
// The identifier layer (code-span contents) is not judged at all.
const CODE_SPAN_KEPT = [
  md(["AGENTS_MAIN_ROOT"], [["AGENTS_MAIN_ROOT", "agent-main-root"]])("set `the agent-main-root key` here"),
];
// findDrift gives no column: which of two equal spellings stays is pinned by the quoted and bare rows.
const NEIGHBOURS = [
  md(CG, [["confirm gate", "Confirm gate"]])("出口、confirm-gate の Confirm gate を見る"),
  md(J, JEV)("\"jev\" と jev の差"),
];

function runLines(F, label, rows) {
  const drift = F.mod("bin/lib/glossary-drift.js");
  if (!drift) return;
  for (const [name, format, text, want, terms] of rows) {
    let got;
    try {
      got = drift.findDrift(text, format, terms).map((h) => [h.term, h.variant, h.line]);
    } catch (e) {
      got = `threw ${e && e.message}`;
    }
    F.check(`${label} ${name}: ${JSON.stringify(text)} -> ${JSON.stringify(want)}`,
      JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
}

function runCasing(F) {
  runTable(F, "identifier use, recorded example", EXAMPLES);
  runTable(F, "identifier use, casing dropped", CASING_DROPPED);
  runTable(F, "identifier use, casing kept", CASING_KEPT);
  runTable(F, "identifier use, edge character dropped", EDGE_DROPPED);
}

function runKeysAndOptions(F) {
  runTable(F, "identifier use, quoted dropped", QUOTED_DROPPED);
  runTable(F, "identifier use, key dropped", KEY_DROPPED);
  runTable(F, "identifier use, key kept", KEY_KEPT);
  runTable(F, "identifier use, option dropped", OPTION_DROPPED);
  runTable(F, "identifier use, option kept", OPTION_KEPT);
  runLines(F, "identifier use, table", TABLE_LINES);
}

function runContainers(F) {
  runTable(F, "identifier use, container dropped", CONTAINER_DROPPED);
  runTable(F, "identifier use, container kept", CONTAINER_KEPT);
  runTable(F, "identifier use, other word kept", OTHER_WORD_KEPT);
}

// The list is closed: a false positive is fixed with backticks, never with a tenth word.
function runContainerList(F) {
  const context = F.mod("bin/lib/glossary-drift/context.js");
  if (!context) return;
  const words = context.CONTAINER_WORDS;
  if (!F.check("context.js exports CONTAINER_WORDS as a Set", words instanceof Set, Object.keys(context).join(","))) return;
  F.check("CONTAINER_WORDS holds exactly the nine container words",
    JSON.stringify([...words].sort()) === JSON.stringify([...WORDS].sort()), JSON.stringify([...words]));
}

function runBareAndMultiWord(F) {
  runTable(F, "identifier use, bare kept", BARE_KEPT);
  runTable(F, "identifier use, accepted miss", ACCEPTED_MISSES);
  runTable(F, "identifier use, multi-word dropped", MULTI_DROPPED);
  runTable(F, "identifier use, multi-word kept", MULTI_KEPT);
  runTable(F, "identifier use, code span kept", CODE_SPAN_KEPT);
  runTable(F, "identifier use, next to a dropped word", NEIGHBOURS);
}

// [name, text, terms, candidates, findings]: candidates are the hits before the identifier check, so
// a row whose words never reach that check fails. The last `{` / `"` value ends the line: one key.
const LIMIT_MS = 2000;
const PERF = [
  ["kebab tokens joined by ,", "confirm-gate,".repeat(3000), CG, 3000, 0],
  ["kebab tokens joined by (", "confirm-gate(".repeat(3000), CG, 3000, 0],
  ["kebab tokens joined by a Japanese comma", "confirm-gate、".repeat(3000), CG, 3000, 0],
  ["options", "jev|".repeat(10000), J, 10000, 0],
  ["bare words joined by a Japanese comma", "jev、".repeat(10000), J, 10000, 10000],
  ["short kebab tokens", "a-b(".repeat(10000), ["a b"], 10000, 0],
  ["unclosed braces", "jev: { ".repeat(7000), J, 7000, 6999],
  ["quotes", "jev: \"".repeat(7000), J, 7000, 6999],
  ["nested brackets", "jev: [".repeat(4000) + "]".repeat(4000), J, 4000, 0],
  ["table body rows", `a | b\n--- | ---\n${"llm | jev\n".repeat(4000)}`, J, 4000, 4000],
  ["multi-word hits", "、review-round store".repeat(2500), RRS, 2500, 0],
  ["long blank runs", `jev${" ".repeat(200)}`.repeat(500), J, 500, 500],
];

function runPerf(F) {
  const drift = F.mod("bin/lib/glossary-drift.js");
  const extract = F.mod("bin/lib/glossary-drift/extract.js");
  const match = F.mod("bin/lib/glossary-drift/match.js");
  if (!drift || !extract || !match) return;
  for (const [name, text, terms, candidates, findings] of PERF) {
    const reached = match.findVariants(extract.extractCheckableText(text, "markdown"), terms).length;
    F.check(`identifier use perf ${name}: ${candidates} words reach the identifier check`, reached === candidates, `reached=${reached}`);
    const start = Date.now();
    let got;
    try {
      got = drift.findDrift(text, "markdown", terms).length;
    } catch (e) {
      got = `threw ${e && e.message}`;
    }
    const took = Date.now() - start;
    F.check(`identifier use perf ${name}: ${text.length} chars < ${LIMIT_MS} ms (took ${took} ms, findings ${got})`,
      got === findings && took < LIMIT_MS, `took=${took}ms got=${got} want=${findings}`);
  }
}

module.exports = { runCasing, runKeysAndOptions, runContainers, runContainerList, runBareAndMultiWord, runPerf };

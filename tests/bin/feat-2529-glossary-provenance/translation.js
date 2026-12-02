"use strict";
// Tests: bin/check-glossary-provenance
// Tags: TL1, TL2, bin, glossary, provenance, translation, scope:issue-specific
// #2969 part of tests/bin/feat-2529-glossary-provenance-case.js: matchOperations skips only the
// Definition comparison on compareDefinition false; the commit check skips it only when
// definitionTranslation translates (fixed via PLAN_LANG / DOCS_LANG_* in the child env), and adds one
// HINT line for pending definition-only redefines. Holds no case markers.
// lang-check: ignore — Japanese fixture strings are PLAN_LANG intent definitions used as test data.

const C = require("./common");

const { check, eq, ok, mod, DEFS } = C;
const gp = () => mod("bin/lib/glossary-provenance.js");

const SKIP_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "english", DOCS_LANG_PRIVATE: "english" };
const SAME_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "japanese", DOCS_LANG_PRIVATE: "japanese" };
// Unequal DOCS values on a repo without origin: the visibility is unknown, so the comparison stays on.
const UNKNOWN_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "english", DOCS_LANG_PRIVATE: "japanese" };
const HINT = (n) => `  HINT: ${n} definition-only redefine(s) above can be accepted at once on the user's decision: ` +
  "echo \"<<WORKFLOW_GLOSSARY_ACCEPTED: term=* batch=definition-only — <reason>>>\"";
const JA_ALPHA = "最初の用語の新しい定義です。";
const EN_ALPHA = "The first fixture term, translated anew.";

const op = (term, category, operation, definition, fieldsChanged, fields) =>
  ({ term, category, operation, definition, fields: fields || "", fieldsChanged: fieldsChanged === true });
const row = (term, category, operation, definition, extra) => Object.assign({ term, category, operation, definition }, extra || {});
const OPS = () => [
  op("alpha", "user", "redefine", "Translated alpha."),
  op("beta", "user", "add", "Translated beta."),
  op("kilo", "internal", "redefine", "Translated kilo.", true, "[[\"KILO\"],[]]"),
  op("omega", "user", "redefine", "Translated omega."),
  op("gamma", "user", "add", "A gamma."),
  op("delta", "user", "add", "A delta."),
  op("zeta", "user", "add", "A zeta."),
  op("eta", "user", "delete", "An eta."),
];
const ROWS = () => [
  row("alpha", "user", "redefine", "原文のアルファ。"),
  row("beta", "user", "add", "原文のベータ。"),
  row("kilo", "internal", "redefine", "原文のキロ。"),
  row("omega", "user", "redefine", "原文のオメガ。", { identifiers: ["OMEGA"], shortForms: [] }),
  row("gamma", "internal", "add", "A gamma."),
  row("delta", "session", "add", "A delta."),
  row("eta", "user", "delete", ""),
];
const reasons = (res) => (res && res.unmatched ? res.unmatched : []).map((u) => `${u.term}:${u.reason}`).sort();
const OTHERS = ["delta:session-term", "gamma:category-mismatch", "zeta:not-in-intent"];

function compareDefinitionOff() {
  check("compareDefinition false: definition-mismatch disappears, fields / category / session / intent reasons stay", () => {
    eq(reasons(gp().matchOperations(OPS(), ROWS(), [], { compareDefinition: false })),
      ["kilo:fields-unrecorded", "omega:fields-mismatch"].concat(OTHERS).sort());
  });
  check("compareDefinition false: a grant still covers its operation", () => {
    eq(reasons(gp().matchOperations(OPS(), ROWS(), [{ norm: "zeta", operation: "add", category: "user" }], { compareDefinition: false })),
      ["delta:session-term", "gamma:category-mismatch", "kilo:fields-unrecorded", "omega:fields-mismatch"]);
  });
}

function compareDefinitionDefault() {
  const want = ["alpha:definition-mismatch", "beta:definition-mismatch", "kilo:definition-mismatch", "omega:definition-mismatch"]
    .concat(OTHERS).sort();
  check("no opts: the Definition is compared (pre-#2969 result)", () => eq(reasons(gp().matchOperations(OPS(), ROWS(), [])), want));
  for (const opts of [undefined, {}, { compareDefinition: true }, { compareDefinition: "false" }, { compareDefinition: 0 }]) {
    check(`opts ${JSON.stringify(opts)}: the Definition is compared`, () => eq(reasons(gp().matchOperations(OPS(), ROWS(), [], opts)), want));
  }
}

// redefined(tag, env, rows, extraStage) -> { repo, sid, r } after staging alpha's new Definition.
function redefined(tag, env, rows, extraStage) {
  const repo = C.mkRepo(tag);
  C.stageUser(repo, [["alpha", EN_ALPHA], ["omega", DEFS.omega]].concat(extraStage || []));
  const sid = C.approvedSession(tag, rows || [["alpha", "user", "redefine", JA_ALPHA]], { cwd: repo });
  return { repo, sid, r: C.prov(repo, sid, { env }) };
}
const blockedList = (sid) => C.blockedOf(sid).map((b) => `${b.term}/${b.operation}/${b.category}:${b.reason}`).sort();
const inputsOf = (sid) => (C.provRecord(sid) || {}).inputs || {};
const lines = (r) => r.out.split("\n");

function commitSkip() {
  const s = redefined("tr-skip", SKIP_ENV);
  check("skip: a translated redefine passes against the PLAN_LANG intent row", () => {
    eq(s.r.code, 0, `exit (${s.r.all})`);
    ok(/1 operation\(s\) match the approved intent or a grant/.test(s.r.out), `stdout (${s.r.all})`);
    ok(!/BLOCK|HINT:/.test(s.r.all), `no BLOCK / HINT (${s.r.all})`);
    eq(blockedList(s.sid), [], "recorded blocked");
  });
  check("skip: the record carries inputs.definition_match = skip", () => eq(inputsOf(s.sid).definition_match, "skip"));
  const mixed = redefined("tr-skip-mixed", SKIP_ENV, null, [["beta", "An unapproved word."]]);
  check("skip: an add the intent does not hold still blocks (only the Definition comparison is skipped)", () => {
    eq(mixed.r.code, 1, `exit (${mixed.r.all})`);
    eq(blockedList(mixed.sid), ["beta/add/user:not-in-intent"], "recorded blocked");
  });
  const cat = redefined("tr-skip-cat", SKIP_ENV, [["alpha", "internal", "redefine", JA_ALPHA]]);
  check("skip: a category mismatch still blocks", () => {
    eq(cat.r.code, 1, `exit (${cat.r.all})`);
    eq(blockedList(cat.sid), ["alpha/redefine/user:category-mismatch"], "recorded blocked");
  });
}

function commitCompare() {
  for (const [label, env] of [["same language", SAME_ENV], ["unknown visibility", UNKNOWN_ENV]]) {
    const s = redefined(`tr-cmp-${label.replace(/ /g, "-")}`, env);
    check(`${label}: the redefine blocks as definition-mismatch and the record has no definition_match`, () => {
      eq(s.r.code, 1, `exit (${s.r.all})`);
      ok(/BLOCK: alpha redefine user \(definition-only\): definition-mismatch/.test(s.r.out), `stdout (${s.r.all})`);
      eq(blockedList(s.sid), ["alpha/redefine/user:definition-mismatch"], "recorded blocked");
      ok(!("definition_match" in inputsOf(s.sid)), `inputs (${JSON.stringify(inputsOf(s.sid))})`);
    });
  }
}

function earlyCaseCompares() {
  const repo = C.mkRepo("tr-early");
  C.stageUser(repo, [["alpha", EN_ALPHA], ["omega", DEFS.omega]]);
  const sid = C.approvedSession("tr-early", [["alpha", "user", "redefine", JA_ALPHA]], { cwd: repo, approval: false });
  const r = C.prov(repo, sid, { env: SKIP_ENV });
  check("an unapproved intent blocks under a translating config and records no definition_match", () => {
    eq(r.code, 1, `exit (${r.all})`);
    ok(/BLOCK:/.test(r.out), `stdout (${r.all})`);
    ok(C.blockedOf(sid).length === 1 && C.blockedOf(sid)[0].reason !== "definition-mismatch", `blocked ${JSON.stringify(C.blockedOf(sid))}`);
    ok(!("definition_match" in inputsOf(sid)), `inputs (${JSON.stringify(inputsOf(sid))})`);
  });
}

function hintLine() {
  const rows = [["alpha", "user", "redefine", JA_ALPHA], ["omega", "user", "redefine", "原文のオメガ。"]];
  const repo = C.mkRepo("tr-hint");
  C.stageUser(repo, [["alpha", EN_ALPHA], ["omega", "The last fixture term, translated."]]);
  const sid = C.approvedSession("tr-hint", rows, { cwd: repo });
  const r = C.prov(repo, sid, { env: SAME_ENV });
  check("two pending definition-only redefines: one HINT line counting 2, after the BLOCK lines", () => {
    eq(r.code, 1, `exit (${r.all})`);
    const l = lines(r);
    eq(l.filter((x) => x.includes("HINT:")), [HINT(2)], "HINT lines");
    eq(l.filter((x) => /^\s*BLOCK:/.test(x)).length, 2, "BLOCK line count");
    const lastBlock = l.map((x, i) => (/^\s*BLOCK:/.test(x) ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    ok(l.indexOf(HINT(2)) > lastBlock, `HINT after the BLOCK lines (${r.out})`);
  });
  const mixedRepo = C.mkRepo("tr-hint-mixed");
  C.stageUser(mixedRepo, [["alpha", EN_ALPHA], ["beta", "An unapproved word."], ["omega", DEFS.omega]]);
  const mixedSid = C.approvedSession("tr-hint-mixed", [["alpha", "user", "redefine", JA_ALPHA]], { cwd: mixedRepo });
  const m = C.prov(mixedRepo, mixedSid, { env: SAME_ENV });
  check("one definition-only redefine next to an add: the HINT counts 1", () => {
    eq(m.code, 1, `exit (${m.all})`);
    eq(lines(m).filter((x) => x.includes("HINT:")), [HINT(1)], "HINT lines");
  });
}

function noHintLine() {
  const repo = C.mkRepo("tr-nohint");
  C.stageUser(repo, [["alpha", DEFS.alpha], ["beta", "An unapproved word."], ["omega", DEFS.omega]]);
  const sid = C.approvedSession("tr-nohint", [["zz", "session", "add", "A session word."]], { cwd: repo });
  const r = C.prov(repo, sid, { env: SAME_ENV });
  check("only an add pending: BLOCK, no HINT line", () => {
    eq(r.code, 1, `exit (${r.all})`);
    ok(/BLOCK: beta add user/.test(r.out), `stdout (${r.all})`);
    ok(!/HINT:/.test(r.all), `unexpected HINT (${r.all})`);
  });
  const s = redefined("tr-nohint-pass", SAME_ENV, [["alpha", "user", "redefine", EN_ALPHA]]);
  check("a redefine the intent approves word for word: exit 0, no HINT line", () => {
    eq(s.r.code, 0, `exit (${s.r.all})`);
    ok(!/HINT:/.test(s.r.all), `unexpected HINT (${s.r.all})`);
  });
}

module.exports = { compareDefinitionOff, compareDefinitionDefault, commitSkip, commitCompare, earlyCaseCompares, hintLine, noHintLine };

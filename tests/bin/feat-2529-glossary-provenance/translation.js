"use strict";
// Tests: bin/check-glossary-provenance
// Tags: TL1, TL2, bin, glossary, provenance, translation, scope:issue-specific
// #2969 part of tests/bin/feat-2529-glossary-provenance-case.js: matchOperations skips only the
// Definition comparison on compareDefinition false; the commit check skips it only when
// definitionTranslation translates (fixed via PLAN_LANG / DOCS_LANG_* in the child env).
// #3314: opts is the third argument of matchOperations. Holds no case markers.
// lang-check: ignore — Japanese fixture strings are PLAN_LANG intent definitions used as test data.

const C = require("./common");

const { check, eq, ok, mod, DEFS } = C;
const gp = () => mod("bin/lib/glossary-provenance.js");

const SKIP_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "english", DOCS_LANG_PRIVATE: "english" };
const SAME_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "japanese", DOCS_LANG_PRIVATE: "japanese" };
// Unequal DOCS values on a repo without origin: the visibility is unknown, so the comparison stays on.
const UNKNOWN_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "english", DOCS_LANG_PRIVATE: "japanese" };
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
    eq(reasons(gp().matchOperations(OPS(), ROWS(), { compareDefinition: false })),
      ["kilo:fields-unrecorded", "omega:fields-mismatch"].concat(OTHERS).sort());
  });
}

function compareDefinitionDefault() {
  const want = ["alpha:definition-mismatch", "beta:definition-mismatch", "kilo:definition-mismatch", "omega:definition-mismatch"]
    .concat(OTHERS).sort();
  check("no opts: the Definition is compared (pre-#2969 result)", () => eq(reasons(gp().matchOperations(OPS(), ROWS())), want));
  for (const opts of [undefined, {}, { compareDefinition: true }, { compareDefinition: "false" }, { compareDefinition: 0 }]) {
    check(`opts ${JSON.stringify(opts)}: the Definition is compared`, () => eq(reasons(gp().matchOperations(OPS(), ROWS(), opts)), want));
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

function commitSkip() {
  const s = redefined("tr-skip", SKIP_ENV);
  check("skip: a translated redefine passes against the PLAN_LANG intent row", () => {
    eq(s.r.code, 0, `exit (${s.r.all})`);
    ok(/1 operation\(s\) match the approved intent/.test(s.r.out), `stdout (${s.r.all})`);
    ok(!/BLOCK/.test(s.r.all), `no BLOCK (${s.r.all})`);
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
      ok(/BLOCK: alpha redefine user.*: definition-mismatch/.test(s.r.out), `stdout (${s.r.all})`);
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

// The exit of a pending redefine in one language: the intent row says the staged wording and is approved.
function redefineApprovedWordForWord() {
  const repo = C.mkRepo("tr-exit");
  C.stageUser(repo, [["alpha", EN_ALPHA], ["omega", DEFS.omega]]);
  const sid = C.approvedSession("tr-exit", [["alpha", "user", "redefine", JA_ALPHA]], { cwd: repo });
  check("a definition-mismatch redefine passes once the intent row holds the staged wording and is approved again", () => {
    eq(C.prov(repo, sid, { env: SAME_ENV }).code, 1, "exit before the re-approval");
    C.writeIntent(sid, [["alpha", "user", "redefine", EN_ALPHA]]);
    C.reapprove(sid);
    const r = C.prov(repo, sid, { env: SAME_ENV });
    eq(r.code, 0, `exit after the re-approval (${r.all})`);
    eq(blockedList(sid), [], "recorded blocked");
  });
}

module.exports = { compareDefinitionOff, compareDefinitionDefault, commitSkip, commitCompare, earlyCaseCompares, redefineApprovedWordForWord };

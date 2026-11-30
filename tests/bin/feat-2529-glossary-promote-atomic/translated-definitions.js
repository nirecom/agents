"use strict";
// Tests: bin/glossary-promote
// Tags: TL2, bin, glossary, promote, translation, scope:issue-specific
// #2969 part of tests/bin/feat-2529-glossary-promote-atomic.js: `--translated-definitions <file>`
// (a JSON object, term -> translated Definition) writes the translation for each add / redefine
// row it names and the intent wording for the rest; every malformed file, value, key or option use
// is usage (exit 2) before any write. Lang keys are pinned in the child env. Holds no case markers.
// lang-check: ignore — Japanese fixture strings are PLAN_LANG intent definitions used as test data.

const fs = require("fs");
const path = require("path");
const L = require("../feat-2529-glossary-promote/lib");

const { check, eq, ok, LINK, snapshot, unchanged, counters, userTerms, internalTerms, runNode, fwd, TMP } = L;

const TRANSLATE_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "english", DOCS_LANG_PRIVATE: "english" };
const SAME_ENV = { PLAN_LANG: "japanese", DOCS_LANG_PUBLIC: "japanese", DOCS_LANG_PRIVATE: "japanese" };
const PLAN_ANY_ENV = { PLAN_LANG: "any", DOCS_LANG_PUBLIC: "english", DOCS_LANG_PRIVATE: "english" };
const ROWS = [
  ["beta", "user", "add", "新しいベータの定義です。"],
  ["lima", "internal", "add", "新しいリマの定義です。"],
  ["alpha", "user", "redefine", "アルファの新しい定義です。"],
  ["omega", "user", "delete", ""],
  ["zz", "session", "add", "セッションの語です。"],
];
const RELATED = { beta: LINK, lima: LINK };

let fileCount = 0;
// jsonFile(body) -> a fixture file path holding `body` (a string is written as is).
function jsonFile(body) {
  fileCount += 1;
  const p = fwd(path.join(TMP, `translated-${fileCount}.json`));
  fs.writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
  return p;
}
// run(s, extra, env) -> glossary-promote <intent> <repo> --related ... <extra> with the lang env.
function run(s, extra, env) {
  const rel = [];
  for (const [t, l] of Object.entries(RELATED)) rel.push("--related", `${t}=${l}`);
  return runNode("bin/glossary-promote", [fwd(s.intent), s.repo].concat(rel, extra || []), { cwd: s.repo, env: env || TRANSLATE_ENV });
}
const fresh = (tag, rows) => L.session(tag, rows || ROWS);

function writesTranslations() {
  const s = fresh("tr-write");
  const file = jsonFile({ beta: "The fresh beta definition.", alpha: "The renewed alpha definition." });
  const r = run(s, ["--translated-definitions", file]);
  check("a translated promotion exits 0 with the usual counters", () => {
    eq(r.code, 0, `exit (${r.all})`);
    eq(counters(r.out), { ADDED: 2, DELETED: 1, REDEFINED: 1, SKIPPED_EXISTING: 0, SKIPPED_SESSION: 1 }, "counters");
  });
  check("each translated row is written in translation, the rest in the intent wording", () => {
    eq(userTerms(s.repo).beta, "The fresh beta definition.", "user beta (add, translated)");
    eq(userTerms(s.repo).alpha, "The renewed alpha definition.", "user alpha (redefine, translated)");
    eq(internalTerms(s.repo).lima, "新しいリマの定義です。", "internal lima (add, no translation)");
    ok(!("omega" in userTerms(s.repo)), "omega deleted");
  });
  check("the promoted result passes the commit check under the same config", () => {
    L.git(s.repo, ["add", "-A"]);
    const p = L.prov(s.repo, s.sid, { env: TRANSLATE_ENV });
    eq(p.code, 0, `commit check exit (${p.all})`);
  });
  const t = fresh("tr-nofile");
  const plain = run(t, []);
  check("a translating config without the option writes the intent wording (layer 2 passes)", () => {
    eq(plain.code, 0, `exit (${plain.all})`);
    eq(userTerms(t.repo).beta, "新しいベータの定義です。", "user beta");
    eq(userTerms(t.repo).alpha, "アルファの新しい定義です。", "user alpha");
  });
}

function sameLanguageUnchanged() {
  const s = fresh("tr-same");
  const r = run(s, [], SAME_ENV);
  check("same language without the option: the pre-#2969 output and entries", () => {
    eq(r.code, 0, `exit (${r.all})`);
    eq(r.out, "ADDED=2 DELETED=1 REDEFINED=1 SKIPPED_EXISTING=0 SKIPPED_SESSION=1\n", "stdout");
    eq(userTerms(s.repo).beta, "新しいベータの定義です。", "user beta");
    eq(userTerms(s.repo).alpha, "アルファの新しい定義です。", "user alpha");
  });
}

// refused(label, s, extra, env, mention) — exit 2, nothing written, stderr names `mention`.
function refused(label, s, extra, env, mention) {
  check(`${label}: exit 2 and nothing written`, () => {
    const before = snapshot(s.repo);
    const r = run(s, extra, env);
    eq(r.code, 2, `exit (${r.all})`);
    eq(r.out, "", "stdout");
    unchanged(s.repo, before);
    const named = mention instanceof RegExp ? mention.test(r.err) : r.err.includes(mention);
    ok(named, `stderr names ${String(mention)} (${r.err})`);
  });
}

const opt = (...files) => files.flatMap((f) => ["--translated-definitions", f]);
// fileCase(name, body, mention) -> a table row for `body` in a fresh file; mention defaults to its basename.
function fileCase(name, body, mention) {
  const f = jsonFile(body);
  return { name, extra: opt(f), mention: mention === undefined ? path.basename(f) : mention };
}

function usageErrors() {
  const s = fresh("tr-usage");
  const good = jsonFile({ beta: "The fresh beta definition." });
  const missing = fwd(path.join(TMP, "no-such-translations.json"));
  const cases = [
    { name: "the option under a same-language config", extra: opt(good), env: SAME_ENV, mention: "same" },
    { name: "the option under a non-strict PLAN_LANG", extra: opt(good), env: PLAN_ANY_ENV, mention: "plan-not-strict" },
    { name: "an unreadable file", extra: opt(missing), mention: "no-such-translations.json" },
    { name: "a directory as the file", extra: opt(fwd(TMP)), mention: path.basename(TMP) },
    fileCase("an empty file", ""),
    fileCase("broken JSON", "{\"beta\": "),
    fileCase("a JSON array", "[\"beta\"]"),
    fileCase("JSON null", "null"),
    fileCase("a JSON string", "\"beta\""),
    fileCase("a JSON number", "1"),
    fileCase("a number value", { beta: 1 }, "beta"),
    fileCase("a null value", { beta: null }, "beta"),
    fileCase("an object value", { beta: { x: 1 } }, "beta"),
    fileCase("an empty value", { beta: "" }, "beta"),
    fileCase("a value with a newline", { beta: "Line one.\nLine two." }, "beta"),
    fileCase("a value with a carriage return", { beta: "Line one.\rLine two." }, "beta"),
    fileCase("a term with no row as a key", { kappa: "Some definition." }, "kappa"),
    fileCase("a delete row's term as a key", { omega: "Some definition." }, "omega"),
    fileCase("a session row's term as a key", { zz: "Some definition." }, "zz"),
    fileCase("keys differing only in case", "{\"beta\": \"One.\", \"Beta\": \"Two.\"}", /beta/i),
    { name: "the option given twice", extra: opt(good, good), mention: "--translated-definitions" },
    { name: "the option without a value", extra: ["--translated-definitions"], mention: "--translated-definitions" },
  ];
  for (const { name, extra, env, mention } of cases) refused(name, s, extra, env || TRANSLATE_ENV, mention);
}

// The JSON transport exists so a Definition may hold `:`, `|` and backticks (detail Accepted
// Tradeoffs); a quote and a backslash also need the JSON escape. Each is written verbatim.
function metacharTranslations() {
  const s = fresh("tr-meta");
  const want = {
    beta: "The `beta` key: a | b, as in `x|y: z`.",
    alpha: "Quoted \"alpha\" with a backslash C:\\dir\\x and a pipe | stays: `a:b`.",
  };
  const r = run(s, opt(jsonFile(want)));
  check("a translation holding : | ` \" \\ is promoted (exit 0)", () => eq(r.code, 0, `exit (${r.all})`));
  check("each metacharacter translation is the written Definition exactly", () => {
    eq(userTerms(s.repo).beta, want.beta, "user beta");
    eq(userTerms(s.repo).alpha, want.alpha, "user alpha");
  });
  check("the metacharacter result passes the commit check", () => {
    L.git(s.repo, ["add", "-A"]);
    const p = L.prov(s.repo, s.sid, { env: TRANSLATE_ENV });
    eq(p.code, 0, `commit check exit (${p.all})`);
  });
}

// An empty JSON object is a valid file naming no row: every row takes the intent wording.
function emptyObject() {
  const s = fresh("tr-empty-object");
  const r = run(s, opt(jsonFile({})));
  check("{} with translatable rows exits 0 and writes the intent wording", () => {
    eq(r.code, 0, `exit (${r.all})`);
    eq(counters(r.out), { ADDED: 2, DELETED: 1, REDEFINED: 1, SKIPPED_EXISTING: 0, SKIPPED_SESSION: 1 }, "counters");
    eq(userTerms(s.repo).beta, "新しいベータの定義です。", "user beta");
    eq(userTerms(s.repo).alpha, "アルファの新しい定義です。", "user alpha");
    eq(internalTerms(s.repo).lima, "新しいリマの定義です。", "internal lima");
  });
  const t = fresh("tr-empty-norows", [["omega", "user", "delete", ""]]);
  const d = runNode("bin/glossary-promote", [fwd(t.intent), t.repo].concat(opt(jsonFile({}))), { cwd: t.repo, env: TRANSLATE_ENV });
  check("{} in a session with no add or redefine row exits 0", () => {
    eq(d.code, 0, `exit (${d.all})`);
    eq(counters(d.out), { ADDED: 0, DELETED: 1, REDEFINED: 0, SKIPPED_EXISTING: 0, SKIPPED_SESSION: 0 }, "counters");
    ok(!("omega" in userTerms(t.repo)), "omega deleted");
  });
}

function hostileKeys() {
  const s = fresh("tr-hostile");
  for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const f = jsonFile(`{"${key}": "A planted definition.", "beta": "The fresh beta definition."}`);
    refused(`a ${key} key`, s, ["--translated-definitions", f], TRANSLATE_ENV, key);
  }
  const t = fresh("tr-hostile-row", [["constructor", "user", "add", "コンストラクタの定義です。"]]);
  check("a real add row named constructor takes its translation", () => {
    const r = runNode("bin/glossary-promote", [fwd(t.intent), t.repo, "--related", `constructor=${LINK}`,
      "--translated-definitions", jsonFile({ constructor: "The constructor definition." })], { cwd: t.repo, env: TRANSLATE_ENV });
    eq(r.code, 0, `exit (${r.all})`);
    eq(userTerms(t.repo).constructor, "The constructor definition.", "user constructor");
  });
}

module.exports = { writesTranslations, sameLanguageUnchanged, usageErrors, metacharTranslations, emptyObject, hostileKeys };

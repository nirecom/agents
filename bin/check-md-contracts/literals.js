"use strict";

// Literal checks over the prompt files: the declared required literals (required-literals.json),
// every `$AGENTS_MAIN_ROOT/<path>` a prompt names, every flag it passes to a bin tool, and every
// `<<WORKFLOW_...>>` sentinel it shows.

const path = require("path");
const { isPrompt, stripComments } = require("./md");
const { InputError } = require("./tree");

const TABLE_REL = "bin/check-md-contracts/required-literals.json";
const TABLE_KEYS = ["note", "textSentinels", "rows"];
const ROW_KEYS = ["id", "md", "has", "lacks", "src", "srcHas"];

// table(own) → the JSON table once its schema holds; a row that checks nothing is an input error.
function table(own) {
  const t = own(TABLE_REL);
  const bad = (what) => {
    throw new InputError(`${TABLE_REL}: ${what}`);
  };
  const isStr = (v) => typeof v === "string";
  if (t === null || typeof t !== "object" || Array.isArray(t)) bad("is not an object");
  for (const k of Object.keys(t).filter((key) => !TABLE_KEYS.includes(key))) bad(`unknown key ${k}`);
  if (!Array.isArray(t.rows)) bad("rows is not an array");
  if (t.textSentinels !== undefined && !(Array.isArray(t.textSentinels) && t.textSentinels.every((s) => s && isStr(s.name) && isStr(s.reason)))) bad("textSentinels entries need a string name and reason");
  t.rows.forEach((row, i) => {
    const at = `rows[${i}]${row && isStr(row.id) ? ` (${row.id})` : ""}`;
    if (row === null || typeof row !== "object" || Array.isArray(row)) bad(`${at} is not an object`);
    for (const k of Object.keys(row).filter((key) => !ROW_KEYS.includes(key))) bad(`${at} has the unknown key ${k}`);
    if (!isStr(row.id) || row.id === "") bad(`${at} needs a string id`);
    const mds = [].concat(row.md);
    if (row.md === undefined || mds.length === 0 || !mds.every((f) => isStr(f) && f !== "")) bad(`${at} needs md: a path or a non-empty list of paths`);
    for (const k of ["has", "lacks", "src", "srcHas"]) if (row[k] !== undefined && !isStr(row[k])) bad(`${at} ${k} is not a string`);
    if (row.has === undefined && row.lacks === undefined) bad(`${at} has neither has nor lacks, so it checks nothing`);
    if (row.has === "" || row.lacks === "") bad(`${at} has an empty has or lacks`);
    if (row.srcHas !== undefined && row.src === undefined) bad(`${at} has srcHas without src`);
    if (row.src !== undefined && row.has === undefined && row.srcHas === undefined) bad(`${at} has src but neither has nor srcHas to look for in it`);
  });
  return t;
}

function requiredLiterals(tree, own) {
  const out = [];
  for (const row of table(own).rows) {
    for (const file of [].concat(row.md)) {
      const text = tree.read(file);
      if (text === null) {
        out.push({ file, message: `[${row.id}] file of ${TABLE_REL} is missing` });
        continue;
      }
      if (row.has !== undefined && !text.includes(row.has)) out.push({ file, message: `[${row.id}] lacks ${JSON.stringify(row.has)}` });
      if (row.lacks !== undefined && text.includes(row.lacks)) out.push({ file, message: `[${row.id}] contains ${JSON.stringify(row.lacks)}` });
    }
    if (row.src === undefined) continue;
    const src = tree.read(row.src);
    const want = row.srcHas === undefined ? row.has : row.srcHas;
    if (src === null) out.push({ file: row.src, message: `[${row.id}] source of ${TABLE_REL} is missing` });
    else if (!src.includes(want)) out.push({ file: row.src, message: `[${row.id}] source no longer has ${JSON.stringify(want)}` });
  }
  return out;
}

const PATH_RE = /\$AGENTS_MAIN_ROOT\/((?:bin|skills|hooks|rules|agents|docs)\/[A-Za-z0-9_./-]*)([<{*]?)/g;

function referencedPaths(tree) {
  const out = [];
  for (const file of tree.files.filter(isPrompt)) {
    for (const m of (tree.read(file) || "").matchAll(PATH_RE)) {
      if (m[2] !== "") continue;
      const rel = m[1].replace(/[./]+$/, "");
      if (!tree.has(rel) && !tree.files.some((f) => f.startsWith(`${rel}/`))) out.push({ file, message: `names $AGENTS_MAIN_ROOT/${rel}, which does not exist` });
    }
  }
  return out;
}

// A bin tool's own files: the entry, its sibling directory, bin/lib/<name> modules, and every
// file they reach through a literal relative require, `path.join(__dirname, ...)`, or
// `path.join(<X>_ROOT, ...)` from the checkout root.
const REQ_RE = /require\(\s*(?:"(\.{1,2}\/[^"]+)"|'(\.{1,2}\/[^']+)'|path\.join\(__dirname,\s*((?:"[^"]+"\s*,?\s*)+)\)|path\.join\([A-Z_]*ROOT,\s*((?:"[^"]+"\s*,?\s*)+)\))|(?:^|\s)(?:source|\.) "\$[A-Z_]*DIR\/([^"$]+)"/gm;
const joined = (args) => [...args.matchAll(/"([^"]+)"/g)].map((s) => s[1]).join("/");

function resolveRel(tree, from, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  return [base, `${base}.js`, `${base}/index.js`].find((rel) => tree.has(rel)) || null;
}

function toolFiles(tree, tool) {
  const base = tool.replace(/\.(js|sh|py)$/, "");
  const name = path.posix.basename(base);
  const todo = tree.files.filter((rel) => rel === tool || rel.startsWith(`${base}/`) || rel.startsWith(`${base}.`) || rel.startsWith(`bin/lib/${name}/`) || rel.startsWith(`bin/lib/${name}.`));
  const seen = new Set(todo);
  while (todo.length > 0) {
    const rel = todo.pop();
    for (const m of (tree.read(rel) || "").matchAll(REQ_RE)) {
      let hit;
      if (m[4]) hit = resolveRel(tree, "", joined(m[4]));
      else hit = resolveRel(tree, rel, m[1] || m[2] || `./${m[3] ? joined(m[3]) : m[5]}`);
      if (hit && !seen.has(hit)) {
        seen.add(hit);
        todo.push(hit);
      }
    }
  }
  return [...seen];
}

// knows(text, flag): the tool declares the flag where an argument parser reads it — a quoted
// "--x" (or "--x=" prefix), a quoted bare "x" (a name list or args["x"] of a generic parser), a
// shell case arm `--x)` / `--x|--y)` / `--x=*)`, a parseArgs option `x: { type: ... }`, or a
// property read `args.x` of such a parser's result. A bare word in a comment or a variable name
// is no declaration.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function knows(text, flag) {
  const dashed = escapeRe(flag);
  const bare = escapeRe(flag.slice(2));
  return [
    new RegExp(`["'\`](?:--)?${bare}(?:["'\`]|(?<=--${bare})=)`),
    new RegExp(`(?:^|[\\s(|])${dashed}(?:=\\*)?(?:\\|[^)\\n]*)?\\)`, "m"),
    new RegExp(`(?:^|[\\s{,])(?:${bare}|"${bare}"|'${bare}')\\s*:\\s*\\{[^}]*\\btype\\s*:`, "m"),
    flag.slice(2).includes("-") ? null : new RegExp(`[\\w\\])]\\.${bare}(?![\\w$(-])`),
  ].some((re) => re !== null && re.test(text));
}

const CALL_RE = /\$AGENTS_MAIN_ROOT\/(bin\/[A-Za-z0-9_./-]+)"?([^`\n|]*)/g;

function toolFlags(tree) {
  const out = [];
  const seen = new Map();
  for (const file of tree.files.filter(isPrompt)) {
    for (const m of (tree.read(file) || "").matchAll(CALL_RE)) {
      const tool = m[1];
      if (!tree.has(tool)) continue;
      const args = m[2].split("$AGENTS_MAIN_ROOT")[0];
      for (const f of args.matchAll(/(?:^|[\s[])(--[a-z][a-z0-9-]*)/g)) {
        const key = `${tool} ${f[1]}`;
        if (!seen.has(key)) seen.set(key, toolFiles(tree, tool).some((rel) => knows(stripComments(tree.read(rel) || ""), f[1])));
        if (!seen.get(key)) out.push({ file, message: `passes ${f[1]} to ${tool}, whose files never mention it` });
      }
    }
  }
  return out;
}

// A sentinel a prompt shows must still be one: a Bash sentinel sentinel-patterns.js accepts, a
// name some hook or bin code spells, or a declared textSentinels name. A placeholder name
// (`WORKFLOW_CONFIRM_{STAGE}`) is skipped. The corpus is code only: this checker's own files
// and data files (a token list, a JSON table) spell names that no hook acts on.
const SENTINEL_RE = /<<(WORKFLOW_[A-Z0-9_]*)([^\n`]*?)>>/g;
const isCode = (rel) => /^(hooks|bin)\//.test(rel) && !rel.startsWith("bin/check-md-contracts/") && /(?:\.(?:js|cjs|mjs|sh|py)|\/[^./]+)$/.test(rel);

function sentinels(tree, own) {
  const { isSentinel } = tree.module("hooks/lib/sentinel-patterns.js");
  const declared = new Set((table(own).textSentinels || []).map((s) => s.name));
  let code = null;
  const spelled = (name) => {
    if (code === null) code = tree.files.filter(isCode).map((rel) => tree.read(rel) || "").join("\n");
    return new RegExp(`${name}(?![A-Z0-9_])`).test(code);
  };
  const out = [];
  for (const file of tree.files.filter(isPrompt)) {
    for (const m of (tree.read(file) || "").matchAll(SENTINEL_RE)) {
      if (/^[{<*]/.test(m[2]) || declared.has(m[1]) || isSentinel(`echo "${m[0]}"`) || spelled(m[1])) continue;
      out.push({ file, message: `shows ${m[0]}: neither a sentinel-patterns.js pattern nor any hook or bin code knows ${m[1]}` });
    }
  }
  return out;
}

module.exports = {
  checks: {
    "required-literals": requiredLiterals,
    "referenced-paths": referencedPaths,
    "tool-flags": toolFlags,
    sentinels,
  },
};

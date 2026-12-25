"use strict";
// The bash reader of the TL3 declaration check (#3333): which settings.json references of a bash file
// need the declaration, and which tests/ files it calls by a fixed path. Variables are shared by the
// files one TL3 test is made of, because a sourced file sees them.

const path = require("node:path");
const { scanLine } = require("../parts/bash-scan");

const SETTINGS = "settings.json";
const SELF = String.raw`\$\(dirname (?:\$0|\$\{0\}|\$\{BASH_SOURCE(?:\[0\])?\}|\$BASH_SOURCE)\)|\$\{BASH_SOURCE(?:\[0\])?%/\*\}`;
const REF = new RegExp(String.raw`^(?:(${SELF})|\$\{?(\w+)\}?)((?:/[^/]*)*)$`);
const CALLEE = new RegExp(String.raw`(?:(?:${SELF}|\$\{?\w+\}?)/|(?<![\w./-]))(?:[\w.-]+/)*[\w.-]+\.(?:sh|js|cjs|mjs)\b`, "g");
const ASSIGN = /(?:^|[\s;&|({])([A-Za-z_]\w*)=/g;
const REBOUND = [/\bfor\s+(\w+)\s+in\b/g, /\bread\s+(?:-\w+\s+)*(\w+(?:[ \t]+\w+)*)/g];
const TEMP_NAMES = new Set(["TMPDIR", "TMP", "TEMP"]);
const TEMP_MAKER = /\b(?:mktemp|make_tmp)\b/;
const EMBEDDED_JOIN = /\b(?:join|resolve)\(((?:[^()]|\([^()]*\))*?)["'`]settings\.json["'`]\s*\)/g;
const MAX_WORD = 2000;
const MAX_DEPTH = 8;

// codeOf(text) — the text with comments cut, line numbers kept, and a quote closed before a slash
// ("$X"/a) moved out of the way.
function codeOf(text) {
  return String(text).split("\n")
    .map((l) => (/^\s*#/.test(l) ? "" : scanLine(l.replace(/\r$/, "")).code.replace(/["']\//g, "/")))
    .join("\n");
}

// wordAt(code, from) — the shell word that starts at from, quotes and $( ) kept whole.
function wordAt(code, from) {
  const stack = [];
  const limit = Math.min(code.length, from + MAX_WORD);
  let i = from;
  for (; i < limit; i += 1) {
    const c = code[i];
    const top = stack[stack.length - 1];
    if (top === "'") {
      if (c === "'") stack.pop();
    } else if (c === "\\") i += 1;
    else if (c === "$" && code[i + 1] === "(") {
      stack.push(")");
      i += 1;
    } else if (c === '"') {
      if (top === '"') stack.pop();
      else stack.push('"');
    } else if (top === '"') continue;
    else if (c === "'") stack.push("'");
    else if (c === "(") stack.push(")");
    else if (c === ")" && top === ")") stack.pop();
    else if (!top && /[\s;&|()<>]/.test(c)) break;
  }
  return code.slice(from, i);
}

const unquote = (w) => w.replace(/["']/g, "");

// collectVars(vars, code, rel) — adds the assignments of code to vars: name -> [{ value, rel, local }]; a
// loop or `read` variable gets a null value (nothing settles it).
function collectVars(vars, code, rel) {
  const add = (name, value, local) => vars.set(name, [...(vars.get(name) || []), { value, rel, local }]);
  for (const m of code.matchAll(ASSIGN)) {
    const value = unquote(wordAt(code, m.index + m[0].length));
    const before = code.slice(code.lastIndexOf("\n", m.index) + 1, m.index + 1);
    if (value !== "") add(m[1], value, /\blocal\s[^;&|]*$/.test(before));
  }
  for (const re of REBOUND) for (const m of code.matchAll(re)) for (const n of m[1].split(/\s+/)) add(n, null, false);
}

// valuesOf(vars, name, rel) — the assignments a use in rel may see: a function's local stays in its file.
const valuesOf = (vars, name, rel) => (vars.get(name) || []).filter((v) => !v.local || v.rel === rel);

// resolve(vars, word, rel) — the repo path a word names ("" the checkout root), or null.
function resolve(vars, word, rel, depth = 0) {
  if (word === null || depth > MAX_DEPTH) return null;
  const cd = /^\$\(cd (.+?) && pwd(?: -P)?\)$/.exec(word);
  const w = cd ? cd[1].trim() : word;
  const m = REF.exec(w);
  if (!m) return null;
  let base = path.posix.dirname(rel);
  if (m[2] === "SCRIPT_CHECKOUT_ROOT") base = "";
  else if (m[2]) {
    const values = new Map(valuesOf(vars, m[2], rel).map((v) => [resolve(vars, v.value, v.rel, depth + 1), true]));
    if (values.size !== 1) return null;
    [base] = values.keys();
  }
  if (base === null || /[$`]/.test(m[3])) return null;
  const p = path.posix.normalize(`./${base}${m[3]}`).replace(/\/$/, "");
  return p === "." ? "" : p;
}

// isTemp(vars, value, rel) — every path a value written in rel names starts at a temporary directory.
function isTemp(vars, value, rel, depth = 0) {
  if (value === null || depth > MAX_DEPTH) return false;
  if (value.startsWith("/tmp/")) return true;
  if (/^[$`]\(?/.test(value) && TEMP_MAKER.test(value) && !/^\$\{/.test(value)) return true;
  const named = value.split(/\s+/).map((w) => /\$\{?(\w+|[@*])/.exec(w)).filter(Boolean);
  return named.length > 0 && named.every((m) => tempName(vars, m[1], rel, depth + 1));
}

function tempName(vars, name, rel, depth) {
  const values = valuesOf(vars, name, rel);
  if (values.length === 0) return TEMP_NAMES.has(name);
  return values.every((v) => isTemp(vars, v.value, v.rel, depth));
}

// baseBefore(line, at) — the path text that ends at the slash before settings.json.
function baseBefore(line, at) {
  let depth = 0;
  let i = at - 1;
  for (; i >= 0; i -= 1) {
    const c = line[i];
    if (c === ")" || c === "}") depth += 1;
    else if (c === "(" || c === "{") {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0 && /[\s"'`=;|&<>,]/.test(c)) break;
  }
  return unquote(line.slice(i + 1, at));
}

// needs(vars, base, rel) — <base>/settings.json is, or may be, the checkout's settings.json.
function needs(vars, base, rel) {
  if (/(?:^|\/)\.claude$/.test(base)) return false;
  if (!/[$`]/.test(base)) return /^[./]*$/.test(base);
  if (isTemp(vars, base, rel)) return false;
  const p = resolve(vars, base, rel);
  return p === null || p === "";
}

// embeddedNeeds(args) — a path.join(…, "settings.json") written in a heredoc or an inline script.
const embeddedNeeds = (args) => !/\.claude["'`]\s*,\s*$/.test(args) && !/\b(?:tmpdir|mkdtempSync)\b/.test(args);

// refsOf(vars, code, rel) -> [line] of the settings.json references that need the declaration.
function refsOf(vars, code, rel) {
  if (!code.includes(SETTINGS)) return [];
  const out = [];
  code.split("\n").forEach((line, idx) => {
    if (!line.includes(SETTINGS)) return;
    const paths = [...line.matchAll(/\/settings\.json(?![\w-])/g)].some((m) => needs(vars, baseBefore(line, m.index), rel));
    const joins = [...line.matchAll(EMBEDDED_JOIN)].some((m) => embeddedNeeds(m[1]));
    if (paths || joins) out.push(idx + 1);
  });
  return out;
}

// calleesOf(vars, code, rel, index) — the existing tests/ files code names by a fixed path.
function calleesOf(vars, code, rel, index) {
  const out = new Set();
  for (const line of code.split("\n")) {
    if (/^\s*case_begin\b/.test(line)) continue;
    for (const [raw] of unquote(line).matchAll(CALLEE)) {
      const at = raw.indexOf("tests/");
      const p = raw.startsWith("$") ? resolve(vars, raw, rel) : raw;
      if (p !== null && index.paths.has(p)) out.add(p);
      else if (at >= 0 && index.paths.has(raw.slice(at))) out.add(raw.slice(at));
    }
  }
  return [...out];
}

module.exports = { codeOf, collectVars, refsOf, calleesOf };

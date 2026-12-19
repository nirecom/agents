"use strict";
// The JS reader of the prose-read check (#1452): the readFileSync / readFile / createReadStream
// calls of a JS test whose first argument names a prompt/docs .md. Comments, strings and template
// text are not code, so a call written inside them is fixture text. Rules: prose-read-gate.md.

const T = require("./targets");

const READS = /\b(readFileSync|readFile|createReadStream)\s*\(/g;
const ASSIGNS = /\b(?:const|let|var)\s+([\w$]+)\s*=\s*/g;
const WRITES = new Set(["writeFileSync", "appendFileSync", "writeFile", "appendFile"]);
const REGEX_PREV = /^$|[(,=:[!&|?{};+\-*%<>~^]/;
const OPEN = "([{";
const CLOSE = ")]}";

// codeMask(text) — 1 for every character outside comments, strings, template text and regex literals.
function codeMask(text) {
  const m = new Uint8Array(text.length);
  const tpl = [];
  let st = "code";
  let braces = 0;
  let prev = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const n = text[i + 1];
    if (st === "code") {
      if (c === "/" && n === "/") st = "line";
      else if (c === "/" && n === "*") st = "block";
      else if (c === "'" || c === '"') st = c;
      else if (c === "`") st = "tpl";
      else if (c === "/" && REGEX_PREV.test(prev)) st = "re";
      else if (c === "}" && tpl.length > 0 && tpl[tpl.length - 1] === braces) {
        tpl.pop();
        st = "tpl";
      } else {
        if (c === "{") braces += 1;
        if (c === "}") braces -= 1;
        m[i] = 1;
        if (!/\s/.test(c)) prev = c;
      }
      if (st === "line" || st === "block") i += 1;
    } else if (st === "line") {
      if (c === "\n") {
        st = "code";
        m[i] = 1;
      }
    } else if (st === "block") {
      if (c === "*" && n === "/") {
        st = "code";
        i += 1;
      }
    } else if (c === "\\") i += 1;
    else if (st === "tpl") {
      if (c === "`") st = "code";
      else if (c === "$" && n === "{") {
        tpl.push(braces);
        st = "code";
        i += 1;
      }
    } else if (st === "re") {
      if (c === "[") st = "re-class";
      else if (c === "/" || c === "\n") st = "code";
    } else if (st === "re-class") {
      if (c === "]") st = "re";
    } else if (c === st || c === "\n") st = "code";
    if (st === "code" && m[i] === 0) prev = "a";
  }
  return m;
}

// argEnd(text, m, from) — the index of the first code `,` / `)` at depth 0 from `from`.
function argEnd(text, m, from, stopAtComma = true) {
  let depth = 0;
  for (let j = from; j < text.length; j += 1) {
    if (!m[j]) continue;
    const c = text[j];
    if (OPEN.includes(c)) depth += 1;
    else if (CLOSE.includes(c)) {
      if (depth === 0) return j;
      depth -= 1;
    } else if (c === "," && depth === 0 && stopAtComma) return j;
  }
  return text.length;
}

// insideWrite(text, m, at) — the call at `at` is an argument of a write call in the same statement.
function insideWrite(text, m, at) {
  let depth = 0;
  for (let k = at - 1; k >= 0; k -= 1) {
    if (!m[k]) continue;
    const c = text[k];
    if (CLOSE.includes(c)) depth += 1;
    else if (OPEN.includes(c)) {
      if (depth > 0) depth -= 1;
      else if (c === "(") {
        const name = /([\w$]+)\s*$/.exec(text.slice(Math.max(0, k - 80), k));
        if (name && WRITES.has(name[1])) return true;
      } else return false;
    } else if (c === ";" && depth === 0) return false;
  }
  return false;
}

function splitArgs(s) {
  const out = [];
  const m = codeMask(s);
  let from = 0;
  while (from <= s.length) {
    const end = argEnd(s, m, from);
    out.push(s.slice(from, end).trim());
    if (end >= s.length || s[end] !== ",") break;
    from = end + 1;
  }
  return out.filter((a) => a !== "");
}

const strLit = (a) => {
  const m = /^(["'])([^"'\\]*)\1$/.exec(a) || /^`()([^`$\\]*)`$/.exec(a);
  return m ? m[2] : null;
};

// rootPrefix(env, rel, a) — the root prefix an expression is (undefined: not a root).
function rootPrefix(env, rel, a) {
  if (a === "__dirname") return T.selfDir(rel);
  return env.roots.has(a) ? env.roots.get(a) : undefined;
}

// pathOf(env, rel, expr) -> { base, rest } of path.join / path.resolve, a template or a concatenation.
function pathOf(env, rel, expr) {
  let m = /^path\.(?:join|resolve)\(([\s\S]*)\)$/.exec(expr);
  if (m) {
    const args = splitArgs(m[1]);
    const lits = args.slice(1).map(strLit);
    if (args.length === 0 || lits.some((x) => x === null)) return null;
    return { base: rootPrefix(env, rel, args[0]), rest: lits.join("/") };
  }
  m = /^`\$\{\s*([\w$]+)\s*\}\/([^`$\\]*)`$/.exec(expr) || /^([\w$]+)\s*\+\s*["'/]+([^"'\\]*)["']$/.exec(expr);
  return m ? { base: rootPrefix(env, rel, m[1]), rest: m[2] } : null;
}

function tailOf(env, rel, expr) {
  if (/^[\w$]+$/.test(expr)) return env.paths.get(expr) || null;
  const p = pathOf(env, rel, expr);
  if (p) return p.base === undefined ? null : T.targetTail(T.under(p.base, p.rest));
  const s = strLit(expr);
  return s === null ? null : T.targetTail(s);
}

function assign(env, rel, name, expr) {
  env.roots.delete(name);
  env.paths.delete(name);
  const p = pathOf(env, rel, expr);
  const direct = rootPrefix(env, rel, expr);
  if (direct !== undefined) env.roots.set(name, direct);
  else if (p && p.base !== undefined && /^(\.\.?\/?)*$/.test(p.rest)) {
    if (p.base === null) env.roots.set(name, null);
    else {
      const r = T.under(p.base, p.rest || ".");
      if (r !== null) env.roots.set(name, r);
    }
  } else {
    const tail = tailOf(env, rel, expr);
    if (tail) env.paths.set(name, tail);
  }
}

// findings(text, rel) -> [{ line, tail, code, op }] in source order.
function findings(text, rel) {
  const src = String(text);
  const m = codeMask(src);
  const events = [];
  for (const x of src.matchAll(ASSIGNS)) if (m[x.index]) events.push({ at: x.index, kind: "assign", x });
  for (const x of src.matchAll(READS)) if (m[x.index]) events.push({ at: x.index, kind: "read", x });
  events.sort((a, b) => a.at - b.at);
  const env = { roots: new Map([["SCRIPT_CHECKOUT_ROOT", ""]]), paths: new Map() };
  const lineOf = (i) => src.slice(0, i).split("\n").length;
  const out = [];
  for (const e of events) {
    const open = e.at + e.x[0].length;
    if (e.kind === "assign") {
      let end = open;
      while (end < src.length && !(m[end] && (src[end] === ";" || src[end] === "\n"))) {
        end = m[end] && OPEN.includes(src[end]) ? argEnd(src, m, end + 1, false) + 1 : end + 1;
      }
      assign(env, rel, e.x[1], src.slice(open, end).trim());
      continue;
    }
    if (insideWrite(src, m, e.at)) continue;
    const tail = tailOf(env, rel, src.slice(open, argEnd(src, m, open)).trim());
    if (!tail) continue;
    const close = argEnd(src, m, open, false);
    const eol = src.indexOf("\n", close);
    const after = src.slice(close + 1, eol < 0 ? src.length : eol);
    const lineCount = /^[^;]*?\.split\(.*?\)\s*\.length\b/.test(after);
    out.push({ line: lineOf(e.at), tail, code: lineCount ? T.LINE_COUNT : T.TEXT_READ, op: e.x[1] });
  }
  return out;
}

module.exports = { findings, codeMask };

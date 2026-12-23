"use strict";

const PUNCT = [">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=",
  "^=", "**", "<<", ">>"];
const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);
const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

class LexError extends Error {}

function lex(src, startLine) {
  const st = { s: src, i: 0, line: startLine || 1 };
  const toks = lexUntil(st, null);
  return toks;
}

function readEscape(st) {
  const c = st.s[st.i + 1];
  st.i += 2;
  if (c === "\n") { st.line++; return ""; }
  if (c === "u" || c === "x") {
    const m = c === "x" ? /^[0-9a-fA-F]{2}/.exec(st.s.slice(st.i)) : /^(\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4})/.exec(st.s.slice(st.i));
    if (!m) return c;
    st.i += m[0].length;
    return String.fromCodePoint(parseInt(m[0].replace(/[{}]/g, ""), 16));
  }
  return c in ESCAPES ? ESCAPES[c] : c;
}

function readString(st, q) {
  const line = st.line;
  let v = "";
  st.i++;
  for (;;) {
    const c = st.s[st.i];
    if (c === undefined || c === "\n") throw new LexError(`unterminated string (line ${line})`);
    if (c === q) { st.i++; return { t: "str", v, line }; }
    if (c === "\\") { v += readEscape(st); continue; }
    v += c;
    st.i++;
  }
}

function readTemplate(st) {
  const line = st.line;
  const parts = [];
  let v = "";
  st.i++;
  for (;;) {
    const c = st.s[st.i];
    if (c === undefined) throw new LexError(`unterminated template (line ${line})`);
    if (c === "`") { st.i++; parts.push(v); return { t: "tpl", parts, line }; }
    if (c === "\\") { v += readEscape(st); continue; }
    if (c === "$" && st.s[st.i + 1] === "{") {
      parts.push(v);
      v = "";
      st.i += 2;
      parts.push(lexUntil(st, "}"));
      continue;
    }
    if (c === "\n") st.line++;
    v += c;
    st.i++;
  }
}

function readRegex(st) {
  const line = st.line;
  let inClass = false;
  st.i++;
  for (;;) {
    const c = st.s[st.i];
    if (c === undefined || c === "\n") throw new LexError(`unterminated regex (line ${line})`);
    if (c === "\\") { st.i += 2; continue; }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) break;
    st.i++;
  }
  st.i++;
  while (/[a-z]/i.test(st.s[st.i] || "")) st.i++;
  return { t: "regex", line };
}

function regexAllowed(toks) {
  const p = toks[toks.length - 1];
  if (!p) return true;
  if (p.t === "id") return REGEX_AFTER_WORD.has(p.v);
  if (p.t === "punc") return ![")", "]", "}", "++", "--"].includes(p.v);
  return false;
}

function lexUntil(st, close) {
  const toks = [];
  let depth = 0;
  if (st.i === 0 && st.s.startsWith("#!")) while (st.i < st.s.length && st.s[st.i] !== "\n") st.i++;
  while (st.i < st.s.length) {
    const c = st.s[st.i];
    const two = st.s.slice(st.i, st.i + 2);
    if (c === "\n") { st.line++; st.i++; continue; }
    if (/\s/.test(c)) { st.i++; continue; }
    if (two === "//") { while (st.i < st.s.length && st.s[st.i] !== "\n") st.i++; continue; }
    if (two === "/*") {
      const end = st.s.indexOf("*/", st.i + 2);
      if (end < 0) throw new LexError(`unterminated comment (line ${st.line})`);
      st.line += (st.s.slice(st.i, end).match(/\n/g) || []).length;
      st.i = end + 2;
      continue;
    }
    if (c === "\"" || c === "'") { toks.push(readString(st, c)); continue; }
    if (c === "`") { toks.push(readTemplate(st)); continue; }
    if (c === "/" && regexAllowed(toks)) { toks.push(readRegex(st)); continue; }
    const id = /^[A-Za-z_$][\w$]*/.exec(st.s.slice(st.i, st.i + 200));
    if (id) { toks.push({ t: "id", v: id[0], line: st.line }); st.i += id[0].length; continue; }
    const num = /^(0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(\.\d*)?([eE][+-]?\d+)?|\.\d+)n?/.exec(st.s.slice(st.i, st.i + 100));
    if (num) { toks.push({ t: "num", v: num[0], line: st.line }); st.i += num[0].length; continue; }
    if (c === "}" && close === "}" && depth === 0) { st.i++; return toks; }
    if (c === "{") depth++;
    if (c === "}") depth--;
    const p = PUNCT.find((x) => st.s.startsWith(x, st.i)) || c;
    if (!/^[-+*/%=<>!&|^~?:;,.()[\]{}]+$/.test(p)) throw new LexError(`unrecognized character ${JSON.stringify(c)} (line ${st.line})`);
    toks.push({ t: "punc", v: p, line: st.line });
    st.i += p.length;
  }
  if (close !== null) throw new LexError("unterminated template expression");
  return toks;
}

const OPEN = { "(": ")", "[": "]", "{": "}" };
const CLOSERS = [")", "]", "}"];
const isP = (t, v) => t && t.t === "punc" && t.v === v;
const isId = (t, v) => t && t.t === "id" && (v === undefined || t.v === v);

function matchClose(toks, i) {
  const open = toks[i].v;
  let depth = 0;
  for (let j = i; j < toks.length; j++) {
    if (toks[j].t !== "punc") continue;
    if (toks[j].v === open) depth++;
    else if (toks[j].v === OPEN[open] && --depth === 0) return j;
  }
  throw new LexError(`unbalanced ${open} (line ${toks[i].line})`);
}

function splitTop(toks, a, b, sep) {
  const out = [];
  let depth = 0;
  let start = a;
  for (let i = a; i < b; i++) {
    const t = toks[i];
    if (t.t === "punc" && OPEN[t.v]) depth++;
    else if (t.t === "punc" && CLOSERS.includes(t.v)) depth--;
    else if (depth === 0 && isP(t, sep)) { out.push([start, i]); start = i + 1; }
  }
  if (start < b) out.push([start, b]);
  return out;
}

function exprEnd(toks, a, b) {
  let depth = 0;
  for (let k = a; k < b; k++) {
    const t = toks[k];
    if (t.t === "punc" && OPEN[t.v]) depth++;
    else if (t.t === "punc" && CLOSERS.includes(t.v)) { if (--depth < 0) return k; }
    else if (depth === 0 && (isP(t, ";") || isP(t, ","))) return k;
    const prev = toks[k - 1];
    if (depth === 0 && k > a && t.line > prev.line && t.t !== "punc"
      && (prev.t !== "punc" || CLOSERS.includes(prev.v))) return k;
  }
  return b;
}

module.exports = { lex, LexError, OPEN, isP, isId, matchClose, splitTop, exprEnd };

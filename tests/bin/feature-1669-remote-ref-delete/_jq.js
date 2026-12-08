"use strict";
// _jq.js — helper for the #1669 gh stub (not a test): node _jq.js '<expr>' < json.
// Evaluates the small jq subset a `gh ... --jq` call in the code under test may use, printing a
// string result raw as gh does. Subset: `.`, `.a.b`, `.a[0]`, string literals with \(...)
// interpolation, `+`, `//`, `[a, b]`, `(...)`, `|`, `@tsv`, `@text`, `tostring`, `ascii_downcase`,
// `join("s")`. Anything else exits 3, which the stub turns into a real jq run when one exists.

const expr = process.argv[2] || ".";
const unsupported = (why) => {
  process.stderr.write(`jq stub: unsupported expression (${why}): ${expr}\n`);
  process.exit(3);
};

function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      let j = i + 1;
      let depth = 0;
      while (j < src.length && !(src[j] === '"' && depth === 0)) {
        if (src[j] === "\\" && src[j + 1] === "(") { depth++; j += 2; continue; }
        if (src[j] === "\\") { j += 2; continue; }
        if (depth > 0 && src[j] === ")") depth--;
        j++;
      }
      if (j >= src.length) unsupported("unterminated string");
      toks.push({ t: "str", v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (src.startsWith("//", i)) { toks.push({ t: "op", v: "//" }); i += 2; continue; }
    if ("|+,()[]".includes(c)) { toks.push({ t: "op", v: c }); i++; continue; }
    const m = /^(\.[A-Za-z_][A-Za-z0-9_]*|\.|@[a-z]+|[A-Za-z_][A-Za-z0-9_]*|[0-9]+)/.exec(src.slice(i));
    if (!m) unsupported(`token at ${i}`);
    toks.push({ t: "word", v: m[0] });
    i += m[0].length;
  }
  return toks;
}

function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => peek() && peek().t === "op" && peek().v === v;
  const take = (v) => { if (!isOp(v)) unsupported(`expected ${v}`); p++; };

  function pipeline() {
    const parts = [alt()];
    while (isOp("|")) { p++; parts.push(alt()); }
    return (x) => parts.reduce((acc, f) => f(acc), x);
  }
  function alt() {
    const parts = [sum()];
    while (isOp("//")) { p++; parts.push(sum()); }
    if (parts.length === 1) return parts[0];
    return (x) => {
      for (const f of parts.slice(0, -1)) {
        const v = f(x);
        if (v !== null && v !== undefined && v !== false) return v;
      }
      return parts[parts.length - 1](x);
    };
  }
  function sum() {
    const parts = [postfix()];
    while (isOp("+")) { p++; parts.push(postfix()); }
    return (x) => parts.map((f) => f(x)).reduce((a, b) => (a === null ? b : b === null ? a : a + b));
  }
  function postfix() {
    let f = term();
    while (isOp("[")) {
      p++;
      const n = peek();
      if (!n || n.t !== "word" || !/^[0-9]+$/.test(n.v)) unsupported("index");
      p++;
      take("]");
      const g = f;
      f = (x) => { const v = g(x); return Array.isArray(v) ? (v[Number(n.v)] ?? null) : null; };
    }
    while (peek() && peek().t === "word" && peek().v.startsWith(".") && peek().v !== ".") {
      const key = peek().v.slice(1);
      p++;
      const g = f;
      f = (x) => { const v = g(x); return v && typeof v === "object" ? (v[key] ?? null) : null; };
    }
    return f;
  }
  function term() {
    const tk = peek();
    if (!tk) unsupported("unexpected end");
    if (tk.t === "str") { p++; return interp(tk.v); }
    if (tk.t === "op" && tk.v === "(") { p++; const f = pipeline(); take(")"); return f; }
    if (tk.t === "op" && tk.v === "[") {
      p++;
      const items = [];
      if (!isOp("]")) {
        items.push(pipeline());
        while (isOp(",")) { p++; items.push(pipeline()); }
      }
      take("]");
      return (x) => items.map((f) => f(x));
    }
    if (tk.t === "word") {
      p++;
      if (tk.v === ".") return (x) => x;
      if (tk.v.startsWith(".")) {
        const key = tk.v.slice(1);
        return (x) => (x && typeof x === "object" ? (x[key] ?? null) : null);
      }
      if (tk.v === "@tsv") return (x) => (Array.isArray(x) ? x.map(text).join("\t") : unsupported("@tsv input"));
      if (tk.v === "@text" || tk.v === "tostring") return (x) => text(x);
      if (tk.v === "ascii_downcase") return (x) => String(x).toLowerCase();
      if (tk.v === "join") {
        take("(");
        const sep = peek();
        if (!sep || sep.t !== "str") unsupported("join separator");
        p++;
        take(")");
        return (x) => (Array.isArray(x) ? x.map(text).join(sep.v) : unsupported("join input"));
      }
    }
    return unsupported(`term ${tk.v}`);
  }
  const f = pipeline();
  if (p !== toks.length) unsupported("trailing tokens");
  return f;
}

function text(v) {
  return v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
}

// interp(body) — a string literal; \(expr) spans are evaluated against the input.
function interp(body) {
  const pieces = [];
  let i = 0;
  while (i < body.length) {
    if (body[i] === "\\" && body[i + 1] === "(") {
      let j = i + 2;
      let depth = 1;
      while (j < body.length && depth > 0) {
        if (body[j] === "(") depth++;
        else if (body[j] === ")") depth--;
        j++;
      }
      const f = parse(body.slice(i + 2, j - 1));
      pieces.push((x) => text(f(x)));
      i = j;
      continue;
    }
    if (body[i] === "\\") {
      const esc = { n: "\n", t: "\t", '"': '"', "\\": "\\" }[body[i + 1]];
      if (esc === undefined) unsupported("escape");
      pieces.push(() => esc);
      i += 2;
      continue;
    }
    const lit = body[i];
    pieces.push(() => lit);
    i++;
  }
  return (x) => pieces.map((f) => f(x)).join("");
}

let input = "";
process.stdin.on("data", (c) => { input += c; }).on("end", () => {
  let data;
  try { data = JSON.parse(input); } catch (_e) { unsupported("input is not JSON"); }
  const out = parse(expr)(data);
  process.stdout.write((typeof out === "string" ? out : JSON.stringify(out)) + "\n");
});

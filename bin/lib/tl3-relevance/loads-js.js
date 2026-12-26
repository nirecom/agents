"use strict";
// The files a JavaScript file loads with require / import, one step.

const path = require("path").posix;
const { lex, isP, isId, matchClose, splitTop } = require("../../workflow/lib/test-diff-scope/js-lex");

const SUFFIXES = ["", ".js", ".json", ".node", "/index.js"];

// The file node would load for a path without its extension, or null.
function resolveModule(tree, base) {
  if (tree.has(`${base}/package.json`)) return null;
  const hit = SUFFIXES.find((s) => tree.has(base + s));
  return hit === undefined ? null : base + hit;
}

function resolveUnderVariable(tree, fixed) {
  const bases = new Set();
  for (const s of SUFFIXES) {
    for (const f of tree.endingWith(`/${fixed}${s}`)) bases.add(f.slice(0, f.length - s.length));
  }
  return bases.size === 1 ? resolveModule(tree, [...bases][0]) : null;
}

const literalOf = (toks) => {
  if (toks.length !== 1) return null;
  if (toks[0].t === "str") return toks[0].v;
  return toks[0].t === "tpl" && toks[0].parts.length === 1 ? toks[0].parts[0] : null;
};

// path.join(<__dirname or a variable>, "fixed", ...) -> the one repo file it names, or null.
function resolveJoin(tree, dir, toks) {
  if (!isId(toks[0], "path") || !isP(toks[1], ".") || !isId(toks[2], "join") || !isP(toks[3], "(")) return null;
  if (matchClose(toks, 3) !== toks.length - 1) return null;
  const [first, ...rest] = splitTop(toks, 4, toks.length - 1, ",").map(([a, b]) => toks.slice(a, b));
  const parts = rest.map(literalOf);
  if (!first || literalOf(first) !== null || !parts.length || parts.includes(null)) return null;
  if (first.length === 1 && isId(first[0], "__dirname")) return resolveModule(tree, path.join(dir, ...parts));
  const fixed = path.join(...parts).replace(/^(\.\.\/)+/, "");
  return /^\.{0,2}$/.test(fixed) ? null : resolveUnderVariable(tree, fixed);
}

// jsLoads(tree, rel, text) -> { deps: [path], undecided: [reason] }
function jsLoads(tree, rel, text) {
  const deps = [];
  const undecided = [];
  const dir = path.dirname(rel);
  const add = (file, tok) => (file ? deps.push(file) : undecided.push(`${rel}:${tok.line} loads a file that cannot be resolved`));
  const load = (toks, tok) => {
    const spec = literalOf(toks);
    if (spec === null) add(resolveJoin(tree, dir, toks), tok);
    else if (/^\.{1,2}(\/|$)/.test(spec)) add(resolveModule(tree, path.join(dir, spec)), tok);
    else if (/^(\/|\\|file:|[A-Za-z]:)/.test(spec)) add(null, tok);
  };
  const call = (toks, open, tok) => {
    const [arg] = splitTop(toks, open + 1, matchClose(toks, open), ",");
    load(arg ? toks.slice(...arg) : [], tok);
  };
  const scan = (toks) => toks.forEach((t, i) => {
    if (t.t === "tpl") t.parts.filter(Array.isArray).forEach(scan);
    if (t.t !== "id") return;
    const next = toks[i + 1];
    const property = isP(toks[i - 1], ".") && !isId(toks[i - 2], "module");
    if (t.v === "createRequire") add(null, t);
    else if (t.v === "from" && next && next.t === "str") load([next], t);
    else if (property || isP(next, ":")) return;
    else if (t.v === "import" && next && next.t === "str") load([next], t);
    else if ((t.v === "import" || t.v === "require") && isP(next, "(")) call(toks, i + 1, t);
    else if (t.v === "require" && !isP(next, ".") && !isId(toks[i - 1], "typeof")) add(null, t);
  });
  try {
    scan(lex(text));
  } catch (e) {
    undecided.push(`${rel} cannot be parsed: ${e.message}`);
  }
  return { deps, undecided };
}

module.exports = { loads: jsLoads, extensions: [".js", ".cjs", ".mjs"], interpreters: ["node"] };

"use strict";
// The JS reader of the TL3 declaration check (#3333): which settings.json references of a JS file need
// the declaration, and which tests/ files it loads by a fixed path. A file the lexer cannot read
// needs the declaration when it names settings.json outside a .claude directory.

const path = require("node:path");
const { lex, LexError, isP, matchClose, splitTop, exprEnd } = require("../../../../bin/workflow/lib/test-diff-scope/js-lex");
const SH = require("./shell");

const SETTINGS = "settings.json";
const JOINS = new Set(["join", "resolve"]);
const PATH_KEEPERS = new Set(["join", "resolve", "normalize", "realpathSync", "String"]);
const STRING_KEEPERS = new Set(["replace", "replaceAll", "split"]);
const TEMP_MAKERS = new Set(["mkdtempSync", "mkdtemp", "tmpdir", "makeTmp"]);
// Calls that take settings.json as a word to compare, show or name a case, not as a path.
const WORD_CALLS = new Set(["caseBegin", "includes", "endsWith", "startsWith", "indexOf", "log", "error"]);
const COMPARE = new Set(["===", "!==", "==", "!="]);
const OPERAND_STOP = new Set([",", "=", ":", ";", "?", "=>", "&&", "||", "??"]);
const NO_VARS = new Map();

const strOf = (t) => {
  if (!t) return null;
  if (t.t === "str") return t.v;
  return t.t === "tpl" && t.parts.length === 1 ? t.parts[0] : null;
};
const isId = (t) => Boolean(t) && t.t === "id";
const isDecl = (t) => isId(t) && ["const", "let", "var"].includes(t.v);

// lists(toks) — toks and the token list of every template expression in it.
function lists(toks) {
  const inner = toks.filter((t) => t.t === "tpl").flatMap((t) => t.parts.filter(Array.isArray));
  return [toks, ...inner.flatMap(lists)];
}

// varsOf(all) — name -> [token list] of every value a name gets; a parameter gets null (unknown).
function varsOf(all) {
  const vars = new Map();
  const add = (name, value) => vars.set(name, [...(vars.get(name) || []), value]);
  for (const toks of all) {
    const opens = [];
    toks.forEach((t, i) => {
      if (isP(t, "(")) opens.push(i);
      const from = isP(t, ")") ? opens.pop() : undefined;
      const callable = isId(toks[from - 1]) && (toks[from - 1].v === "function" || (isId(toks[from - 2]) && toks[from - 2].v === "function"));
      if (from !== undefined && (callable || isP(toks[i + 1], "=>"))) {
        for (const p of toks.slice(from + 1, i)) if (isId(p)) add(p.v, null);
      }
      if (!isId(t)) return;
      if (isP(toks[i + 1], "=>")) add(t.v, null);
      else if (isP(toks[i + 1], "=") && !isP(toks[i - 1], ".")) add(t.v, toks.slice(i + 2, exprEnd(toks, i + 2, toks.length)));
      else if (isDecl(toks[i - 1]) && isId(toks[i + 1]) && toks[i + 1].v === "of") add(t.v, null);
    });
  }
  return vars;
}

// callOf(toks) -> { name, args } when the whole expression is one dotted call, else null.
function callOf(toks) {
  const open = toks.findIndex((t) => isP(t, "("));
  if (open < 1 || !toks.slice(0, open).every((t) => isId(t) || isP(t, "."))) return null;
  if (matchClose(toks, open) !== toks.length - 1) return null;
  return { name: toks[open - 1].v, args: splitTop(toks, open + 1, toks.length - 1, ",").map(([a, b]) => toks.slice(a, b)) };
}

const literal = (toks) => (toks.length === 1 ? strOf(toks[0]) : null);

// resolve(env, toks) — the repo path an expression names ("" the checkout root), or null.
function resolve(env, toks, depth = 0) {
  if (!toks || toks.length === 0 || depth > 8) return null;
  if (toks.length === 1 && isId(toks[0])) {
    if (toks[0].v === "__dirname") return path.posix.dirname(env.rel);
    const values = env.vars.get(toks[0].v) || [];
    return values.length === 1 ? resolve(env, values[0], depth + 1) : null;
  }
  const call = callOf(toks);
  if (!call || !JOINS.has(call.name) || call.args.length === 0) return null;
  const base = resolve(env, call.args[0], depth + 1);
  const rest = call.args.slice(1).map(literal);
  return base === null || rest.includes(null) ? null : under(base, rest);
}

function under(base, rest) {
  const p = path.posix.normalize(["./", base, ...rest].join("/").replace(/\/+/g, "/")).replace(/\/$/, "");
  return p === "." ? "" : p;
}

// isTemp(env, toks) — the expression is a path that starts at a directory known to be temporary.
function isTemp(env, toks, depth = 0) {
  if (!toks || toks.length === 0 || depth > 8) return false;
  if (toks.some((t) => isId(t) && TEMP_MAKERS.has(t.v))) return true;
  const [first, next, after] = toks;
  if (first.t === "tpl") return first.parts[0] === "" && isTemp(env, first.parts[1], depth + 1);
  if (!isId(first)) return false;
  if (!next || isP(next, "+") || (isP(next, ".") && isId(after) && STRING_KEEPERS.has(after.v))) {
    const values = env.vars.get(first.v) || [];
    return values.length > 0 && values.every((v) => isTemp(env, v, depth + 1));
  }
  const call = callOf(toks);
  return Boolean(call) && PATH_KEEPERS.has(call.name) && isTemp(env, call.args[0], depth + 1);
}

// needs(env, base, mid) — <base>/<mid>/settings.json is, or may be, the checkout's settings.json.
function needs(env, base, mid) {
  const dirs = mid.filter((x) => x === null || x !== "").join("/").split("/").filter(Boolean);
  if (dirs[dirs.length - 1] === ".claude" || isTemp(env, base)) return false;
  const p = resolve(env, base);
  return p === null || mid.includes(null) || under(p, mid) === "";
}

// operandBefore(toks, plus) — the operand of a `+` chain that ends before index plus.
function operandBefore(toks, plus) {
  let depth = 0;
  let i = plus - 1;
  for (; i >= 0; i -= 1) {
    const t = toks[i];
    if (t.t === "punc" && [")", "]", "}"].includes(t.v)) depth += 1;
    else if (t.t === "punc" && ["(", "[", "{"].includes(t.v)) {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0 && ((t.t === "punc" && OPERAND_STOP.has(t.v)) || (isId(t) && t.v === "return"))) break;
  }
  return toks.slice(i + 1, plus);
}

// literalNeeds(env, toks, i, open, v) — the string v at toks[i], the argument of the call opened at open.
function literalNeeds(env, toks, i, open, v) {
  const dir = v.slice(0, -SETTINGS.length).replace(/\/$/, "");
  const caller = open !== undefined && isId(toks[open - 1]) ? toks[open - 1].v : "";
  if ([toks[i - 1], toks[i + 1]].some((t) => t && t.t === "punc" && COMPARE.has(t.v))) return false;
  if (WORD_CALLS.has(caller)) return false;
  if (JOINS.has(caller)) {
    const args = splitTop(toks, open + 1, matchClose(toks, open), ",");
    const k = args.findIndex(([a, b]) => i >= a && i < b);
    if (k > 0) return needs(env, toks.slice(...args[0]), [...args.slice(1, k).map(([a, b]) => literal(toks.slice(a, b))), dir]);
  }
  if (isP(toks[i - 1], "+")) {
    const base = operandBefore(toks, i - 1);
    const tail = strOf(base[base.length - 1]);
    return !(tail !== null && /\.claude\/?$/.test(tail)) && needs(env, base, [dir]);
  }
  if (caller === "require" && dir.startsWith(".")) return under(path.posix.dirname(env.rel), [dir]) === "";
  return /^[./]*$/.test(dir);
}

// templateNeeds(env, tpl) — a settings.json path written in a template with expressions.
function templateNeeds(env, tpl) {
  return tpl.parts.some((part, p) => {
    if (typeof part !== "string" || !part.includes(SETTINGS)) return false;
    const m = p > 0 ? /^((?:\/[\w.-]+)*)\/settings\.json(?![\w-])/.exec(part) : null;
    if (m && needs(env, tpl.parts[p - 1], [m[1]])) return true;
    return SH.refsOf(NO_VARS, m ? part.slice(m[0].length) : part, env.rel).length > 0;
  });
}

function refsIn(env, toks) {
  const out = [];
  const opens = [];
  toks.forEach((t, i) => {
    if (t.t === "punc" && ["(", "[", "{"].includes(t.v)) opens.push(i);
    if (t.t === "punc" && [")", "]", "}"].includes(t.v)) opens.pop();
    const v = strOf(t);
    let hit = false;
    if (v === null) hit = t.t === "tpl" && templateNeeds(env, t);
    else if (v === SETTINGS || v.endsWith(`/${SETTINGS}`)) {
      hit = /[\s$]/.test(v) ? SH.refsOf(NO_VARS, v, env.rel).length > 0 : literalNeeds(env, toks, i, opens[opens.length - 1], v);
    } else if (v.includes(`/${SETTINGS}`)) hit = SH.refsOf(NO_VARS, v, env.rel).length > 0;
    if (hit) out.push(t.line);
  });
  return out;
}

// fixedPath(env, toks, i) — the repo path the token at i loads: a relative require / import, a
// path.join call, or a string that ends in a tests/ path; null when there is none.
function fixedPath(env, toks, i) {
  const v = strOf(toks[i]);
  if (v !== null) {
    const caller = isP(toks[i - 1], "(") && isId(toks[i - 2]) ? toks[i - 2].v : "";
    if (caller === "caseBegin") return null;
    const loads = caller === "require" || caller === "import" || (isId(toks[i - 1]) && toks[i - 1].v === "from");
    if (loads) return v.startsWith(".") ? under(path.posix.dirname(env.rel), [v]) : null;
  }
  const text = v !== null ? v : toks[i].t === "tpl" && toks[i].parts[toks[i].parts.length - 1];
  const tail = typeof text === "string" && /(?:^|\/)(tests\/[\w./-]+)$/.exec(text);
  if (tail) return tail[1];
  if (!isId(toks[i]) || !JOINS.has(toks[i].v) || !isP(toks[i + 1], "(")) return null;
  const args = splitTop(toks, i + 2, matchClose(toks, i + 1), ",").map(([a, b]) => toks.slice(a, b));
  const rest = args.slice(1).map(literal);
  if (args.length < 2 || rest.includes(null)) return null;
  const base = resolve(env, args[0]);
  if (base !== null) return under(base, rest);
  return rest[0].startsWith("tests") ? under("", rest) : null;
}

// read(text, rel, index) -> { refs: [line], callees: [rel] }.
function read(text, rel, index) {
  const src = String(text);
  try {
    const all = lists(lex(src));
    const env = { rel, vars: varsOf(all) };
    const refs = src.includes(SETTINGS) ? all.flatMap((toks) => refsIn(env, toks)) : [];
    const named = all.flatMap((toks) => toks.map((_t, i) => fixedPath(env, toks, i))).filter((p) => p !== null);
    return { refs, callees: [...new Set(named.map(index.find).filter(Boolean))] };
  } catch (e) {
    if (!(e instanceof LexError)) throw e;
    const at = src.split("\n").findIndex((l) => l.replace(/\.claude["'`,\s/]*settings\.json/g, "").includes(SETTINGS));
    return { refs: at < 0 ? [] : [at + 1], callees: [] };
  }
}

module.exports = { read };

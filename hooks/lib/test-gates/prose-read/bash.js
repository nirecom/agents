"use strict";
// The bash reader of the prose-read check (#1452): the reads of prompt/docs .md files a bash test
// makes, line by line. Comments and heredoc bodies come from parts/bash-scan.js; an operation
// written inside a quote is fixture text, not a read. Rules: docs/architecture/claude-code/prose-read-gate.md.

const { scanLine, heredocTerm, heredocEnds } = require("../parts/bash-scan");
const T = require("./targets");

const OPS = new Set(["grep", "rg", "wc", "awk", "sed", "cat", "head", "tail", "cut", "diff", "cmp"]);
const PATTERN_FIRST = new Set(["grep", "rg", "awk", "sed"]);
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "time", "{", "}"]);
const DECLARE = new Set(["local", "export", "readonly", "declare", "typeset"]);
const ASSIGN = /^[A-Za-z_]\w*=/;
const SELF = String.raw`\$\(dirname (?:\$0|\$\{0\}|\$\{BASH_SOURCE(?:\[0\])?\}|\$BASH_SOURCE)\)|\$\{BASH_SOURCE(?:\[0\])?%/\*\}`;
const REF = new RegExp(String.raw`^(?:(${SELF})|\$\{?(\w+)\}?)((?:/[^/]*)*)$`);

// commands(code) -> [{ words: [raw], redirs: [{ op, raw }] }]: every simple command of one line,
// those inside $( ), ` ` and ( ) included. A word keeps its quotes and inner substitutions.
function commands(code) {
  const out = [];
  const frames = [];
  const frame = (closer) => ({ closer, words: [], redirs: [], start: -1, redir: null, quote: null });
  let f = frame(null);
  const endWord = (i) => {
    if (f.start < 0) return;
    const raw = code.slice(f.start, i);
    if (f.redir) f.redirs.push({ op: f.redir, raw });
    else f.words.push(raw);
    f.start = -1;
    f.redir = null;
  };
  const endCmd = (i) => {
    endWord(i);
    if (f.words.length > 0 || f.redirs.length > 0) out.push({ words: f.words, redirs: f.redirs });
    f.words = [];
    f.redirs = [];
    f.redir = null;
  };
  const push = (at, closer) => {
    if (f.start < 0 && at >= 0) f.start = at;
    frames.push(f);
    f = frame(closer);
  };
  for (let i = 0; i < code.length; i += 1) {
    const c = code[i];
    if (f.quote === "'") {
      if (c === "'") f.quote = null;
      continue;
    }
    if (c === "\\") {
      if (f.start < 0) f.start = i;
      i += 1;
      continue;
    }
    if (c === "$" && code[i + 1] === "(") {
      push(i, ")");
      i += 1;
      continue;
    }
    if (c === "`" && f.closer !== "`") {
      push(i, "`");
      continue;
    }
    if (f.quote === '"') {
      if (c === '"') f.quote = null;
      continue;
    }
    if (f.closer && c === f.closer) {
      endCmd(i);
      f = frames.pop();
      continue;
    }
    if (c === "'" || c === '"') {
      if (f.start < 0) f.start = i;
      f.quote = c;
    } else if (/\s/.test(c)) endWord(i);
    else if (c === ";" || c === "&" || c === "|" || c === ")") endCmd(i);
    else if (c === "(") {
      endCmd(i);
      push(-1, ")");
    } else if (c === "<" || c === ">") {
      endWord(i);
      if (c === "<" && code[i + 1] === "(") {
        push(-1, ")");
        i += 1;
        continue;
      }
      let op = c;
      while (code[i + 1] === c || code[i + 1] === "&" || code[i + 1] === "|") op += code[++i];
      f.redir = op;
    } else if (f.start < 0) f.start = i;
  }
  while (frames.length > 0) {
    endCmd(code.length);
    f = frames.pop();
  }
  endCmd(code.length);
  return out;
}

const unquote = (raw) => raw.replace(/\\(.)/g, "$1").replace(/["']/g, "");

// refOf(env, rel, u) -> { prefix, rest } of a root reference (rest: "/..." or ""), or null.
function refOf(env, rel, u) {
  const m = REF.exec(u);
  if (!m) return null;
  if (m[1]) return { prefix: T.selfDir(rel), rest: m[3] };
  if (!env.roots.has(m[2])) return null;
  return { prefix: env.roots.get(m[2]), rest: m[3], name: m[2] };
}

// tailOf(env, rel, raw) — the target a word names, or null.
function tailOf(env, rel, raw) {
  const u = unquote(raw);
  const v = /^\$\{?(\w+)\}?$/.exec(u);
  if (v && env.paths.has(v[1])) return env.paths.get(v[1]);
  if (u.startsWith("$")) {
    const r = refOf(env, rel, u);
    if (!r || !r.rest) return null;
    return T.targetTail(T.under(r.prefix, r.rest.slice(1)));
  }
  if (u.startsWith("/") || u.startsWith("~") || u.includes("$")) return null;
  return T.targetTail(u);
}

// rootOf(env, rel, raw) — the root prefix an assigned value names (undefined: not a root).
function rootOf(env, rel, raw) {
  let u = unquote(raw).trim();
  const cd = /^\$\(cd (.+?) && pwd(?: -P)?\)$/.exec(u);
  if (cd) u = cd[1].trim();
  const r = refOf(env, rel, u);
  if (!r || !/^(\/\.\.?)*\/?$/.test(r.rest)) return undefined;
  if (r.prefix === null) return null;
  const p = T.under(r.prefix, r.rest.replace(/^\//, "") || ".");
  return p === null ? undefined : p;
}

function assign(env, rel, word) {
  const eq = word.indexOf("=");
  const name = word.slice(0, eq);
  const raw = word.slice(eq + 1);
  const root = rootOf(env, rel, raw);
  const tail = root === undefined ? tailOf(env, rel, raw) : null;
  env.roots.delete(name);
  env.paths.delete(name);
  if (root !== undefined) env.roots.set(name, root);
  else if (tail) env.paths.set(name, tail);
}

// Options that take a separate value word, per command (a bare value is not an operand).
const VALUE_OPTS = {
  grep: new Set(["-m", "-A", "-B", "-C", "-e", "-f"]),
  rg: new Set(["-m", "-A", "-B", "-C", "-e", "-f", "-g", "-t"]),
  head: new Set(["-n", "-c"]),
  tail: new Set(["-n", "-c"]),
  cut: new Set(["-d", "-f", "-c"]),
  awk: new Set(["-F", "-v", "-f"]),
  sed: new Set(["-e", "-f"]),
};
// A pattern or program given by option: -e/-f (separate or attached), --regexp/--file[=].
const PATTERN_OPT = /^(?:-([ef])(.*)|--(regexp|file)(?:=(.*))?)$/;

// positional(op, args) — the file words a command reads: its options, their values and, for a
// pattern-first command that got no pattern option, the leading pattern word are left out. The
// value of -f/--file is itself a file the command reads.
function positional(op, args) {
  const valued = VALUE_OPTS[op] || new Set();
  const out = [];
  const patternFiles = [];
  let patterned = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!a.startsWith("-") || a === "-") {
      out.push(a);
      continue;
    }
    const m = PATTERN_FIRST.has(op) ? PATTERN_OPT.exec(a) : null;
    if (m) {
      patterned = true;
      const value = m[2] || m[4] || args[(i += 1)];
      if (value && (m[1] === "f" || m[3] === "file")) patternFiles.push(value);
    } else if (valued.has(a)) i += 1;
  }
  const files = PATTERN_FIRST.has(op) && !patterned ? out.slice(1) : out;
  return [...patternFiles, ...files];
}

// readsOf(env, rel, cmd, assigns) -> [{ tail, code, op }]; assigns collects the NAME=value words.
function readsOf(env, rel, cmd, assigns) {
  const w = cmd.words;
  let k = 0;
  while (k < w.length && KEYWORDS.has(w[k])) k += 1;
  while (k < w.length && ASSIGN.test(w[k])) assigns.push(w[k++]);
  const name = w[k];
  if (name && DECLARE.has(name)) assigns.push(...w.slice(k + 1).filter((x) => ASSIGN.test(x)));
  const reads = [];
  const add = (raw, code, op) => {
    const tail = tailOf(env, rel, raw);
    if (tail) reads.push({ tail, code, op });
  };
  const op = OPS.has(name) ? name : null;
  const args = op ? w.slice(k + 1) : [];
  const lineCount = op === "wc" && args.some((a) => /^-[a-zA-Z]*l/.test(a));
  const code = lineCount ? T.LINE_COUNT : T.TEXT_READ;
  const label = lineCount ? "wc -l" : op || "<";
  const operands = positional(op, args);
  for (const a of operands) add(a, code, label);
  for (const r of cmd.redirs) if (r.op === "<") add(r.raw, code, label);
  return reads;
}

// findings(text, rel) -> [{ line, tail, code, op }] in line order.
function findings(text, rel) {
  const env = { roots: new Map([["SCRIPT_CHECKOUT_ROOT", ""]]), paths: new Map() };
  const out = [];
  let hd = null;
  let inString = false;
  String(text).split("\n").forEach((raw, idx) => {
    const line = raw.replace(/\r$/, "");
    if (hd) {
      if (heredocEnds(line, hd)) hd = null;
      return;
    }
    const s = scanLine(line);
    if (inString) {
      if (s.open) inString = false;
      return;
    }
    const assigns = [];
    for (const cmd of commands(s.code)) {
      for (const r of readsOf(env, rel, cmd, assigns)) out.push({ line: idx + 1, ...r });
    }
    for (const a of assigns) assign(env, rel, a);
    if (s.open) inString = true;
    hd = heredocTerm(line);
  });
  return out;
}

module.exports = { findings, commands };

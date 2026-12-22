"use strict";

const META = new Set([" ", "\t", "\n", ";", "&", "|", "<", ">", "(", ")"]);
const TRANSPARENT = new Set(["then", "else", "elif", "do", "!", "time"]);
const REDIR = /^(\d*)(&>>|&>|>>|>&|<&|<<<|<<-|<<|<>|>\||>|<)/;
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?\+?=/;
const DECLARE = new Set(["local", "export", "declare", "readonly", "typeset"]);

class ParseError extends Error {}

function parse(src) {
  const p = { s: src, i: 0, line: 1, heredocs: [] };
  const nodes = parseList(p, new Set());
  if (p.i < p.s.length) throw new ParseError(`unexpected ${JSON.stringify(p.s[p.i])} (line ${p.line})`);
  return nodes;
}

function newline(p) {
  p.i++;
  p.line++;
  for (const h of p.heredocs.splice(0)) {
    const lines = [];
    for (;;) {
      if (p.i >= p.s.length) throw new ParseError(`unterminated heredoc ${h.delim}`);
      const end = p.s.indexOf("\n", p.i);
      const raw = p.s.slice(p.i, end < 0 ? p.s.length : end);
      p.i = end < 0 ? p.s.length : end + 1;
      p.line++;
      if ((h.strip ? raw.replace(/^\t+/, "") : raw) === h.delim) break;
      lines.push(raw);
    }
    h.node.body = lines.join("\n");
  }
}

function skipSpace(p, alsoNewline, keepHash) {
  for (;;) {
    const c = p.s[p.i];
    if (c === " " || c === "\t") p.i++;
    else if (c === "\\" && p.s[p.i + 1] === "\n") { p.i += 2; p.line++; }
    else if (c === "#" && !keepHash) { while (p.i < p.s.length && p.s[p.i] !== "\n") p.i++; }
    else if (alsoNewline && c === "\n") newline(p);
    else return;
  }
}

function peekWord(p) {
  const m = /^[^\s;&|<>()'"`$\\]+/.exec(p.s.slice(p.i, p.i + 64));
  return m ? m[0] : "";
}

function expectWord(p, w) {
  skipSpace(p, true);
  if (peekWord(p) !== w) throw new ParseError(`expected ${w} (line ${p.line})`);
  p.i += w.length;
}

function parseList(p, stops) {
  const nodes = [];
  for (;;) {
    skipSpace(p, true);
    const two = p.s.slice(p.i, p.i + 2);
    if (p.i >= p.s.length) return nodes;
    if (two === ";;" || (p.s[p.i] === ")" && stops.has(")"))) return nodes;
    if (two === "&&" || two === "||") { p.i += 2; continue; }
    if ([";", "&", "|"].includes(p.s[p.i])) { p.i++; continue; }
    const w = peekWord(p);
    const atEnd = META.has(p.s[p.i + w.length]) || p.i + w.length >= p.s.length;
    if (w && atEnd && stops.has(w)) return nodes;
    if (w && atEnd && TRANSPARENT.has(w)) { p.i += w.length; continue; }
    const from = p.i;
    nodes.push(parseCompound(p, w && atEnd ? w : ""));
    if (p.i === from) throw new ParseError(`unexpected ${JSON.stringify(p.s[p.i])} (line ${p.line})`);
  }
}

function parseCompound(p, w) {
  const line = p.line;
  const block = (open, close) => {
    p.i += open.length;
    const body = parseList(p, new Set([close]));
    expectWord(p, close);
    return { type: "block", line, body };
  };
  if (w === "if") return block("if", "fi");
  if (w === "while" || w === "until") return block(w, "done");
  if (w === "{") return block("{", "}");
  if (w === "for") return parseFor(p, line);
  if (w === "case") return parseCase(p, line);
  if (w === "function") {
    p.i += 8;
    skipSpace(p, false);
    const name = peekWord(p);
    p.i += name.length;
    skipSpace(p, false);
    if (p.s.startsWith("()", p.i)) p.i += 2;
    return funcBody(p, name, line);
  }
  if (w === "[[") return parseTest(p, line);
  if (p.s.startsWith("((", p.i)) return { type: "arith", line, text: readBalanced(p, "((", "))") };
  if (p.s[p.i] === "(") {
    p.i++;
    const body = parseList(p, new Set([")"]));
    if (p.s[p.i] !== ")") throw new ParseError(`unclosed ( (line ${line})`);
    p.i++;
    return { type: "block", line, body };
  }
  const cmd = parseSimple(p);
  skipSpace(p, false);
  if (cmd.words.length === 1 && cmd.assigns.length === 0 && p.s.startsWith("()", p.i)) {
    p.i += 2;
    return funcBody(p, cmd.words[0].map((x) => x.v).join(""), line);
  }
  return cmd;
}

function funcBody(p, name, line) {
  skipSpace(p, true);
  const w = peekWord(p);
  if (w !== "{" && p.s[p.i] !== "(") throw new ParseError(`function body of ${name} (line ${line})`);
  return { type: "func", name, line, body: [parseCompound(p, w === "{" ? "{" : "")] };
}

function parseFor(p, line) {
  p.i += 3;
  skipSpace(p, false);
  if (p.s.startsWith("((", p.i)) readBalanced(p, "((", "))");
  const name = peekWord(p);
  p.i += name.length;
  skipSpace(p, true);
  const words = [];
  if (peekWord(p) === "in") {
    p.i += 2;
    for (;;) {
      skipSpace(p, false);
      if ([";", "\n"].includes(p.s[p.i]) || p.i >= p.s.length) break;
      words.push(readWord(p));
    }
  }
  skipSpace(p, true);
  if (p.s[p.i] === ";") p.i++;
  expectWord(p, "do");
  const body = parseList(p, new Set(["done"]));
  expectWord(p, "done");
  return { type: "for", line, name, words, body };
}

function parseCase(p, line) {
  p.i += 4;
  skipSpace(p, false);
  const subject = readWord(p);
  expectWord(p, "in");
  const arms = [];
  for (;;) {
    skipSpace(p, true);
    if (peekWord(p) === "esac") { p.i += 4; return { type: "case", line, subject, arms }; }
    if (p.s[p.i] === "(") p.i++;
    const patterns = [];
    for (;;) {
      skipSpace(p, false);
      patterns.push(readWord(p));
      skipSpace(p, false);
      if (p.s[p.i] === "|") { p.i++; continue; }
      if (p.s[p.i] !== ")") throw new ParseError(`case pattern (line ${p.line})`);
      p.i++;
      break;
    }
    const body = parseList(p, new Set(["esac"]));
    arms.push({ patterns, body });
    const term = /^(;;&|;;|;&)/.exec(p.s.slice(p.i, p.i + 3));
    if (term) p.i += term[0].length;
  }
}

function parseTest(p, line) {
  p.i += 2;
  const words = [];
  for (;;) {
    // A # here is regex or glob text (a|#b), not a comment.
    skipSpace(p, true, true);
    if (p.s.startsWith("]]", p.i)) { p.i += 2; return { type: "cmd", line, assigns: [], redirs: [], words: [[{ t: "lit", v: "[[" }], ...words] }; }
    // A single | is regex alternation after =~.
    const op = /^(&&|\|\||[()<>!|])/.exec(p.s.slice(p.i, p.i + 2));
    if (op) { p.i += op[0].length; continue; }
    if (p.i >= p.s.length) throw new ParseError(`unclosed [[ (line ${line})`);
    words.push(readWord(p));
  }
}

function readBalanced(p, open, close) {
  const start = p.i;
  let depth = 0;
  while (p.i < p.s.length) {
    if (p.s.startsWith(open, p.i)) { depth++; p.i += open.length; continue; }
    if (p.s.startsWith(close, p.i) && --depth === 0) { p.i += close.length; return p.s.slice(start, p.i); }
    if (p.s[p.i] === "\n") p.line++;
    p.i++;
  }
  throw new ParseError(`unclosed ${open}`);
}

// Elements are read as words: a quoted paren must not unbalance the scan, and $(...) must be seen.
function readArray(p) {
  const words = [];
  p.i++;
  for (;;) {
    skipSpace(p, true);
    if (p.s[p.i] === ")") { p.i++; return words; }
    if (p.i >= p.s.length) throw new ParseError(`unclosed ( (line ${p.line})`);
    words.push(readWord(p));
  }
}

function declaresArray(cmd) {
  if (cmd.words.length < 2) return false;
  const head = cmd.words[0].map((x) => x.v || "").join("");
  const last = cmd.words[cmd.words.length - 1];
  if (!DECLARE.has(head) || last.length !== 1 || last[0].t !== "lit" || last[0].q) return false;
  const m = ASSIGN.exec(last[0].v);
  return m !== null && m[0] === last[0].v;
}

function parseSimple(p) {
  const cmd = { type: "cmd", line: p.line, assigns: [], words: [], redirs: [] };
  for (;;) {
    skipSpace(p, false);
    const c = p.s[p.i];
    if (c === undefined || c === "\n" || c === ";" || c === "&" || c === "|" || c === ")") return cmd;
    const r = REDIR.exec(p.s.slice(p.i, p.i + 6));
    if (r && !(c === "<" && p.s[p.i + 1] === "(") && !(c === ">" && p.s[p.i + 1] === "(")) {
      p.i += r[0].length;
      skipSpace(p, false);
      const op = r[2];
      const word = readWord(p);
      const node = { op, word, line: p.line };
      if (op === "<<" || op === "<<-") {
        node.quoted = word.some((x) => x.q);
        p.heredocs.push({ delim: word.map((x) => x.v || "").join(""), strip: op === "<<-", node });
      }
      cmd.redirs.push(node);
      continue;
    }
    if (c === "(" && p.s.startsWith("()", p.i) && cmd.words.length === 1) return cmd;
    if (c === "(") {
      if (!declaresArray(cmd)) throw new ParseError(`unexpected ( (line ${p.line})`);
      // local -a x=() : the builtin's last word is the array assignment itself.
      const name = ASSIGN.exec(cmd.words.pop()[0].v)[1];
      cmd.assigns.push({ name, array: readArray(p) });
      continue;
    }
    const word = readWord(p);
    const m = cmd.words.length === 0 && word[0] && word[0].t === "lit" && !word[0].q ? ASSIGN.exec(word[0].v) : null;
    if (!m) { cmd.words.push(word); continue; }
    const rest = [{ t: "lit", v: word[0].v.slice(m[0].length) }, ...word.slice(1)];
    if (p.s[p.i] === "(") { cmd.assigns.push({ name: m[1], array: readArray(p) }); continue; }
    cmd.assigns.push({ name: m[1], word: rest });
  }
}

const { readWord } = require("./bash-word")({ ParseError, parseList, META });

module.exports = { parse, ParseError, ASSIGN, DECLARE };

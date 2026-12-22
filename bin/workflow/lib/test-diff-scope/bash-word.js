"use strict";

const VAR = /^([#!]?)([A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?$!-])(\[[^\]]*\])?([\s\S]*)$/;

module.exports = ({ ParseError, parseList, META }) => {
  function pushLit(parts, v, q) {
    const last = parts[parts.length - 1];
    if (last && last.t === "lit" && last.q === q) last.v += v;
    else parts.push({ t: "lit", v, q });
  }

  function closeParen(p, what, line) {
    if (p.s[p.i] !== ")") throw new ParseError(`unclosed ${what} (line ${line})`);
    p.i++;
  }

  function skipTo(p, close, line) {
    let depth = 1;
    const start = p.i;
    while (p.i < p.s.length) {
      const c = p.s[p.i];
      if (c === "\\") { p.i += 2; continue; }
      if (c === "\n") p.line++;
      if (c === "'" && close === "}") {
        const end = p.s.indexOf("'", p.i + 1);
        if (end < 0) break;
        p.i = end + 1;
        continue;
      }
      if (c === "{" && close === "}") depth++;
      if (c === "(" && close === ")") depth++;
      if (c === close && --depth === 0) { p.i++; return p.s.slice(start, p.i - 1); }
      p.i++;
    }
    throw new ParseError(`unclosed ${close === "}" ? "${" : "$(("} (line ${line})`);
  }

  function dollar(p, q) {
    const line = p.line;
    const next = p.s[p.i + 1];
    if (p.s.startsWith("$((", p.i)) { p.i += 3; skipTo(p, ")", line); closeParen(p, "$((", line); return { t: "arith", q }; }
    if (next === "(") {
      p.i += 2;
      const body = parseList(p, new Set([")"]));
      closeParen(p, "$(", line);
      return { t: "sub", body, q, line };
    }
    if (next === "{") {
      p.i += 2;
      const m = VAR.exec(skipTo(p, "}", line));
      if (!m) return { t: "var", name: "", pre: "", index: "", op: "?", q };
      return { t: "var", pre: m[1], name: m[2], index: m[3] || "", op: m[4], q };
    }
    const m = /^([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(p.s.slice(p.i + 1, p.i + 128));
    if (!m) { p.i++; return { t: "lit", v: "$", q }; }
    p.i += 1 + m[0].length;
    return { t: "var", pre: "", name: m[0], index: "", op: "", q };
  }

  function backtick(p, q) {
    const line = p.line;
    let j = p.i + 1;
    while (j < p.s.length && p.s[j] !== "`") j += p.s[j] === "\\" ? 2 : 1;
    if (j >= p.s.length) throw new ParseError(`unclosed backtick (line ${line})`);
    const inner = { s: p.s.slice(p.i + 1, j).replace(/\\([`$\\])/g, "$1"), i: 0, line, heredocs: [] };
    p.line += (p.s.slice(p.i, j).match(/\n/g) || []).length;
    p.i = j + 1;
    return { t: "sub", body: parseList(inner, new Set()), q, line };
  }

  function readDouble(p, parts) {
    const line = p.line;
    p.i++;
    for (;;) {
      const c = p.s[p.i];
      if (c === undefined) throw new ParseError(`unterminated string (line ${line})`);
      if (c === "\"") { p.i++; pushLit(parts, "", true); return; }
      if (c === "\\" && "$`\"\\\n".includes(p.s[p.i + 1])) {
        if (p.s[p.i + 1] === "\n") p.line++;
        else pushLit(parts, p.s[p.i + 1], true);
        p.i += 2;
      } else if (c === "$") parts.push(dollar(p, true));
      else if (c === "`") parts.push(backtick(p, true));
      else {
        if (c === "\n") p.line++;
        pushLit(parts, c, true);
        p.i++;
      }
    }
  }

  function readWord(p) {
    const parts = [];
    const start = p.i;
    for (;;) {
      const c = p.s[p.i];
      if (c === undefined) break;
      if ((c === "<" || c === ">") && p.s[p.i + 1] === "(") {
        const line = p.line;
        p.i += 2;
        const body = parseList(p, new Set([")"]));
        closeParen(p, "process substitution", line);
        parts.push({ t: "sub", body, q: false, line });
        continue;
      }
      if (META.has(c)) break;
      if (c === "\\") {
        if (p.s[p.i + 1] === "\n") p.line++;
        else pushLit(parts, p.s[p.i + 1] || "", true);
        p.i += 2;
      } else if (c === "'" || (c === "$" && p.s[p.i + 1] === "'")) {
        const from = p.i + (c === "$" ? 2 : 1);
        let end = from;
        while (end < p.s.length && p.s[end] !== "'") end += c === "$" && p.s[end] === "\\" ? 2 : 1;
        if (end >= p.s.length) throw new ParseError(`unterminated string (line ${p.line})`);
        const v = p.s.slice(from, end);
        p.line += (v.match(/\n/g) || []).length;
        pushLit(parts, v, true);
        p.i = end + 1;
      } else if (c === "\"") readDouble(p, parts);
      else if (c === "$") parts.push(dollar(p, false));
      else if (c === "`") parts.push(backtick(p, false));
      else { pushLit(parts, c, false); p.i++; }
    }
    if (p.i === start) throw new ParseError(`unexpected ${JSON.stringify(p.s[p.i] || "end of file")} (line ${p.line})`);
    return parts;
  }

  return { readWord };
};

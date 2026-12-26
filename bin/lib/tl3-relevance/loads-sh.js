"use strict";
// The files a shell file reads with `source` or `.`, one step.

const path = require("path").posix;

const COMMAND = /(?:^|[;&|(){}!`]|\b(?:then|do|else|elif|if|while|until|builtin|command)\b)[ \t]*(?:\w+=\S*[ \t]+)*(?:source|\.)[ \t]+/gm;
const VARIABLE = "\0";
const CLOSER = { "(": ")", "{": "}" };

// The index after the bracket that closes the one at i, quotes inside it skipped.
function skipBrackets(s, i) {
  const open = s[i];
  let depth = 0;
  for (let k = i; k < s.length; k += 1) {
    if (s[k] === "\\") k += 1;
    else if (s[k] === "'" && open === "(") k = s.indexOf("'", k + 1) < 0 ? s.length : s.indexOf("'", k + 1);
    else if (s[k] === open) depth += 1;
    else if (s[k] === CLOSER[open] && (depth -= 1) === 0) return k + 1;
  }
  return s.length;
}

// The shell word at i, each expansion or glob in it replaced by VARIABLE.
function readWord(s, i) {
  let out = "";
  let quote = "";
  for (let k = i; k < s.length;) {
    const c = s[k];
    if (quote === "'" ? c === "'" : c === quote && quote) { quote = ""; k += 1; }
    else if (quote === "'") { out += c; k += 1; }
    else if (!quote && /[\s;&|()<>]/.test(c)) break;
    else if (!quote && (c === "'" || c === "\"")) { quote = c; k += 1; }
    else if (c === "\\") { out += s[k + 1] || ""; k += 2; }
    else if (c === "$" && CLOSER[s[k + 1]]) { out += VARIABLE; k = skipBrackets(s, k + 1); }
    else if (c === "$") { out += VARIABLE; k += 1 + (/^(?:\w+|[@*#?$!-])?/.exec(s.slice(k + 1, k + 200))[0].length); }
    else if (c === "`") { out += VARIABLE; k = s.indexOf("`", k + 1) < 0 ? s.length : s.indexOf("`", k + 1) + 1; }
    else if (!quote && (/[*?[\]{}]/.test(c) || (c === "~" && k === i))) { out += VARIABLE; k += 1; }
    else { out += c; k += 1; }
  }
  return out;
}

// The end every file the word can name must have, or "" when nothing is fixed.
function fixedTail(word) {
  const tail = word.slice(word.lastIndexOf(VARIABLE) + 1);
  if (word.includes(VARIABLE) && !tail.startsWith("/")) return tail;
  const fixed = path.join("/", tail);
  return fixed === "/" ? "" : fixed;
}

// shLoads(tree, rel, text) -> { deps: [path], undecided: [reason] }
function shLoads(tree, rel, text) {
  const deps = [];
  const undecided = [];
  const code = text.replace(/^[ \t]*#.*$/gm, "").replace(/\\\n/g, " ");
  for (const m of code.matchAll(COMMAND)) {
    const word = readWord(code, m.index + m[0].length);
    if (!word) continue;
    const tail = fixedTail(word);
    const files = tail ? tree.endingWith(tail) : [];
    deps.push(...files);
    // "(note). Next sentence" in a message is prose, not a `.` command.
    const prose = m[0].startsWith(").") && !word.includes("/") && !word.includes(VARIABLE);
    if (!files.length && !prose) undecided.push(`${rel} reads a file that cannot be resolved: ${word.split(VARIABLE).join("$")}`);
  }
  return { deps, undecided };
}

module.exports = { loads: shLoads, extensions: [".sh", ".bash"], interpreters: ["sh", "bash"] };

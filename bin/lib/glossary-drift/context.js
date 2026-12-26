"use strict";
// lang-check: ignore — the Japanese punctuation and particles below are what the matcher reads.
// bin/lib/glossary-drift/context.js — the line and word contexts of the drift check: heading
// lines (table header rows included), fixed-format lines, identifier chunks, capital words, table
// lines and the words that the unprocessed line shows in use as an identifier.
// Matching rules SSOT: docs/architecture/claude-code/glossary-check.md#matching-rules.

const HEADING_RE = /^\s{0,3}#{1,6}\s/;
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
// A line whose whole content is identifier context; add a fixed format here only.
const FIXED_FORMAT_LINE_RE = /^\s*(?:#{1,6}\s+)?Tags:/;
const IDENT_CHAR_RE = /[_=${}]/;
const CAPS_WORD_RE = /^[A-Z][A-Z0-9]+$/;
// A character that continues a word or an identifier: a match next to one is not a whole token.
const BOUNDARY_RE = /[A-Za-z0-9_-]/;
// camelCase / PascalCase (`workflowPlansDir`) may name the identifier in another language.
const CAMEL_RE = /[a-z][A-Z]/;

// headingLines(lines) -> the 0-based indexes of the heading lines and the table header rows.
function headingLines(lines) {
  const out = new Set();
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    const tableHeader = line.includes("|") && next !== undefined && next.includes("|") && TABLE_SEPARATOR_RE.test(next);
    if (HEADING_RE.test(line) || tableHeader) out.add(i);
  });
  return out;
}

// identifierRanges(line) -> [[start, end]] of the identifier chunks: the whitespace-delimited chunks
// holding `_ = $ { }` (the whole of a fixed-format line). One pass over the line.
function identifierRanges(line) {
  if (FIXED_FORMAT_LINE_RE.test(line)) return [[0, line.length]];
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line)) !== null) if (IDENT_CHAR_RE.test(m[0])) out.push([m.index, m.index + m[0].length]);
  return out;
}

const isBoundary = (ch) => ch !== "" && BOUNDARY_RE.test(ch);

// declaredRanges(line, spellings) -> [[start, end]] of the literal whole-token occurrences of the
// declared Identifier spellings.
function declaredRanges(line, spellings) {
  const out = [];
  for (const s of spellings || []) {
    if (!s) continue;
    for (let at = line.indexOf(s); at !== -1; at = line.indexOf(s, at + 1)) {
      if (!isBoundary(at > 0 ? line.charAt(at - 1) : "") && !isBoundary(line.charAt(at + s.length))) out.push([at, at + s.length]);
    }
  }
  return out;
}

const isCapsWord = (text) => CAPS_WORD_RE.test(text);

const isBlank = (ch) => ch === " " || ch === "\t";

function skipBlanks(line, at) {
  let i = at;
  while (i < line.length && isBlank(line[i])) i++;
  return i;
}

function skipBlanksBack(line, at) {
  let i = at;
  while (i > 0 && isBlank(line[i - 1])) i--;
  return i;
}

// tableRows(lines) -> the 0-based indexes of the table lines: a line led by `|`, and a header and
// separator pair with the lines below it, up to a blank line or a heading.
function tableRows(lines) {
  const out = new Set();
  const rows = lines.map((l) => l.replace(/^[\s>]+/, ""));
  let inside = false;
  rows.forEach((row, i) => {
    const heading = HEADING_RE.test(row);
    if (row === "" || heading) inside = false;
    const above = i > 0 ? rows[i - 1] : "";
    if (!inside && row.includes("|") && above.includes("|") && !HEADING_RE.test(above) && TABLE_SEPARATOR_RE.test(row.replace(/\s+/g, " "))) {
      inside = true;
      out.add(i - 1);
    }
    if (inside || row[0] === "|") out.add(i);
  });
  return out;
}

// Lower-case first: a PascalCase token such as `WorkFlow` stays a prose variant.
const CAMEL_WORD_RE = /^[a-z][A-Za-z0-9]*$/;
const KEBAB_WORD_RE = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const LOWER_WORD_RE = /^[a-z0-9]+$/;
const KEBAB_EDGE_RE = /[\s"'()[\]{}<>,;:!?.*~|、。「」『』（）・：；！？【】→]/;
const OPTION_CHAR_RE = /[A-Za-z0-9_"'`-]/;
const PLAIN_VALUE_RE = /(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w-]|\.\w)/y;
const NEXT_KEY_RE = /(?:"[^"]{1,64}"|'[^']{1,64}'|[A-Za-z_][\w-]{0,63})[ \t]{0,8}:/y;

// The list is closed: fix a false positive with backticks, never by adding a word. It names the kinds
// of name / value holder, so it is not the per-term idiom list rejected on 2026-11-01 (#2763).
const CONTAINER_WORDS = new Set(["key", "field", "value", "recipient", "record", "enum", "flag", "column", "property"]);
const WORD_READ_MAX = 11;

function stickyEnd(re, line, at) {
  re.lastIndex = at;
  return re.test(line) ? re.lastIndex : -1;
}

const OPENER_OF = { ")": "(", "]": "[", "}": "{" };

// bracketPairs(line) -> Map from the index of each paired bracket to the index of its partner.
function bracketPairs(line) {
  const pairs = new Map();
  const open = { "(": [], "[": [], "{": [] };
  for (let i = 0; i < line.length; i++) {
    if (open[line[i]]) open[line[i]].push(i);
    else if (OPENER_OF[line[i]] && open[OPENER_OF[line[i]]].length > 0) {
      const from = open[OPENER_OF[line[i]]].pop();
      pairs.set(from, i).set(i, from);
    }
  }
  return pairs;
}

// The end of the closed value at `at`, or -1.
function valueEnd(line, at, pairs) {
  const ch = line.charAt(at);
  if (ch === "[" || ch === "{") {
    if (skipBlanks(line, at + 1) === line.length) return line.length;
    return pairs.has(at) ? pairs.get(at) + 1 : -1;
  }
  if (ch === "\"" || ch === "'") return line.indexOf(ch, at + 1) + 1 || -1;
  return stickyEnd(PLAIN_VALUE_RE, line, at);
}

function onlyClosersFollow(line, at) {
  let i = at;
  while (i < line.length && (OPENER_OF[line[i]] || line[i] === "," || line[i] === ";" || isBlank(line[i]))) i++;
  return i === line.length;
}

function closesAfterKey(line, at, start, pairs) {
  if (!OPENER_OF[line[at]]) return false;
  return pairs.has(at) ? pairs.get(at) < start : onlyClosersFollow(line, at);
}

// The word ending at `end` is a key: a closed value follows, and no prose follows the value.
function isKey(line, start, end, pairs) {
  if (line[end] !== ":") return false;
  const valueAt = valueEnd(line, skipBlanks(line, end + 1), pairs);
  if (valueAt === -1) return false;
  const i = skipBlanks(line, valueAt);
  const ch = line.charAt(i);
  if (ch === "" || closesAfterKey(line, i, start, pairs)) return true;
  const next = skipBlanks(line, i + 1);
  if (ch === "." || ch === "。") return next === line.length;
  if (ch !== "," && ch !== ";") return false;
  return next === line.length || closesAfterKey(line, next, start, pairs) || stickyEnd(NEXT_KEY_RE, line, next) !== -1;
}

function isOption(line, start, end) {
  const right = skipBlanks(line, end);
  if (line[right] === "|" && OPTION_CHAR_RE.test(line.charAt(skipBlanks(line, right + 1)))) return true;
  const left = skipBlanksBack(line, start) - 1;
  return left > 0 && line[left] === "|" && OPTION_CHAR_RE.test(line.charAt(skipBlanksBack(line, left) - 1));
}

function isBesideContainer(line, start, end) {
  const next = skipBlanks(line, end);
  let to = next;
  while (to < line.length && to - next < WORD_READ_MAX && BOUNDARY_RE.test(line[to])) to++;
  if (next > end && CONTAINER_WORDS.has(line.slice(next, to))) return true;
  let at = skipBlanksBack(line, start);
  if (at > 0 && (line[at - 1] === "に" || line[at - 1] === "の")) at = skipBlanksBack(line, at - 1);
  else if (at === start) return false;
  let from = at;
  while (from > 0 && at - from < WORD_READ_MAX && BOUNDARY_RE.test(line[from - 1])) from--;
  return CONTAINER_WORDS.has(line.slice(from, at));
}

// identifierRun(row, start, run, isCapitalTerm) -> the whitespace-free `run` at `start` is used as
// an identifier. row: { text, inTable }, the unprocessed line; its bracket pairs are kept on it.
function identifierRun(row, start, run, isCapitalTerm) {
  const line = row.text;
  const end = start + run.length;
  const before = line.charAt(start - 1);
  const after = line.charAt(end);
  if (CAMEL_WORD_RE.test(run) && CAMEL_RE.test(run)) return true;
  if (KEBAB_WORD_RE.test(run)) {
    return (before === "" || KEBAB_EDGE_RE.test(before)) && (after === "" || KEBAB_EDGE_RE.test(after)) && !line.startsWith("'s", end);
  }
  if (!LOWER_WORD_RE.test(run) || !isCapitalTerm(run)) return false;
  if ((before === "\"" || before === "'") && after === before) return true;
  row.pairs = row.pairs || bracketPairs(line);
  return isKey(line, start, end, row.pairs) || (!row.inTable && isOption(line, start, end)) || isBesideContainer(line, start, end);
}

module.exports = {
  FIXED_FORMAT_LINE_RE, BOUNDARY_RE, CAMEL_RE, CAMEL_WORD_RE, KEBAB_WORD_RE, CONTAINER_WORDS,
  headingLines, tableRows, identifierRanges, declaredRanges, isCapsWord, identifierRun,
};

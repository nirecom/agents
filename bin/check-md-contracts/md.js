"use strict";

// Markdown readers shared by the checks: sections, table rows, backtick spans, frontmatter.

const lines = (text) => text.split(/\r?\n/);

// isPrompt(rel) → whether a repo-relative path is a prompt file a model reads as instructions.
const isPrompt = (rel) => rel === "CLAUDE.md" || /^(skills|agents|rules)\/.+\.md$/.test(rel);

// stripComments(code) → JS/shell code without its /* */, // and whole-line # comments, so prose
// about a name is not read as the code naming it.
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1").replace(/^\s*#.*$/gm, "");

// section(text, heading) → the lines below the first heading whose text equals `heading`
// (or starts with it, when `heading` ends with "*"), up to the next heading of the same or a
// higher level; null when there is no such heading.
function section(text, heading) {
  const all = lines(text);
  const prefix = heading.endsWith("*") ? heading.slice(0, -1) : null;
  let level = 0;
  let start = -1;
  for (let i = 0; i < all.length; i++) {
    const m = /^(#{1,6})\s+(.*?)\s*$/.exec(all[i]);
    if (!m) continue;
    if (start >= 0 && m[1].length <= level) return all.slice(start, i);
    const title = m[2].replace(/\s*\{#[^}]*\}$/, "");
    if (start < 0 && (prefix === null ? title === heading : title.startsWith(prefix))) {
      level = m[1].length;
      start = i + 1;
    }
  }
  return start < 0 ? null : all.slice(start);
}

// headings(text, level) → the heading texts of one level, fenced code included.
function headings(text, level) {
  const re = new RegExp(`^#{${level}}\\s+(.*?)\\s*$`);
  return lines(text).map((l) => re.exec(l)).filter(Boolean).map((m) => m[1]);
}

// cells(line) → the cells of one table row (an escaped `\|` stays inside its cell); null for a
// line that is not a row or is the separator row.
function cells(line) {
  const t = line.trim();
  if (!t.startsWith("|") || /^\|[\s:|-]+\|$/.test(t)) return null;
  const out = [];
  let cur = "";
  for (let i = 1; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (t[i] === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += t[i];
  }
  return out;
}

// rows(lineList) → the table rows of a block, header row included.
const rows = (lineList) => lineList.map(cells).filter(Boolean);

const backticks = (s) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

// frontmatter(text) → { key: string | string[] } of a leading `---` block; null when absent.
// Only the flat key: value and key: + "- item" list forms are read.
function frontmatter(text) {
  const all = lines(text);
  if (all[0] !== "---") return null;
  const out = {};
  let key = null;
  for (let i = 1; i < all.length; i++) {
    const l = all[i];
    if (l === "---") return out;
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l);
    const item = /^\s+-\s+(.*)$/.exec(l);
    if (kv) {
      key = kv[1];
      out[key] = kv[2].replace(/^["']|["']$/g, "");
    } else if (item && key !== null) {
      if (!Array.isArray(out[key])) out[key] = [];
      out[key].push(item[1].replace(/^["']|["']$/g, ""));
    }
  }
  return null;
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const fmt = (list) => `[${[...list].sort().join(", ")}]`;

// captured(text, re) → the distinct values of every defined capture group of a global regex.
const captured = (text, re) => [...new Set([...text.matchAll(re)].flatMap((m) => m.slice(1)).filter((v) => v !== undefined))];

// setDiff(file, what, got, want) → [] when the md set equals the code set; an empty code set is
// a violation too, so a renamed source never passes by finding nothing.
function setDiff(file, what, got, want) {
  if (want.length > 0 && sameSet(got, want)) return [];
  return [{ file, message: `${what}: the md has ${fmt(got)}, the code has ${fmt(want)}` }];
}

module.exports = { isPrompt, stripComments, lines, section, headings, cells, rows, backticks, frontmatter, sameSet, fmt, captured, setDiff };

"use strict";
// tests/lib/tl3-launch-scan.js — static scan for `claude -p` launches in TL3 tests (#3243).
// A TL3 test launches through tl3_claude / spawnTl3 / spawnSyncTl3 so its model is pinned; a direct
// launch is allowed only with a `tl3-claude-direct: <reason>` marker (same or previous line) AND an explicit
// model (--model, or ANTHROPIC_MODEL). Detection is lexical: a launch assembled in a variable or eval is
// not seen. Guard: tests/tests/tl3-launch-model-guard.js.
// CLI: --violations <root> -> "<rel>:<line>" per unpinned launch; --entries <root> -> entry files with a launch.

const fs = require("node:fs");
const path = require("node:path");
const { parseShell } = require("../../bin/check-plans-dir-isolation/shell-lines.js");

const MARKER_RE = /tl3-claude-direct:[ \t]*\S/;
const CLAUDE_TOKEN_RE = /(^|[^A-Za-z0-9_-])claude$/;
const JS_LAUNCH_RE = /\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*(["'`])claude\1\s*,\s*\[/g;
const PRINT_FLAGS = new Set(["-p", "--print"]);

const isModelFlag = (t) => t === "--model" || t.startsWith("--model=");
// An ANTHROPIC_MODEL that names a model: an empty, undefined or null value pins nothing.
const SH_MODEL_ENV_RE = /^ANTHROPIC_MODEL=(?!$|""$|''$)/;
const JS_MODEL_ENV_RE = /ANTHROPIC_MODEL\s*:\s*(?!undefined\b|null\b|""|''|``)\S/;

// --- bash -------------------------------------------------------------------

// One simple command's tokens -> null, or { model } when it is a `claude ... -p` launch.
function shellLaunchOf(tokens) {
  const at = tokens.findIndex((t) => CLAUDE_TOKEN_RE.test(t));
  if (at === -1) return null;
  const after = tokens.slice(at + 1);
  if (!after.some((t) => PRINT_FLAGS.has(t))) return null;
  const model = after.some(isModelFlag) || tokens.slice(0, at).some((t) => SH_MODEL_ENV_RE.test(t));
  return { model };
}

function shellLaunches(text) {
  const found = [];
  const lines = parseShell(text);
  let block = null;
  const flush = () => {
    if (block) for (const l of jsLaunches(block.text)) found.push({ line: block.start + l.line - 1, model: l.model });
    block = null;
  };
  for (const l of lines) {
    if (l.heredoc) {
      if (!block) block = { start: l.line, text: l.text };
      else block.text += "\n" + l.text;
      continue;
    }
    flush();
    if (l.comment) continue;
    for (const cmd of l.execCode.split(/&&|\|\||[;|&()`\n]/)) {
      const hit = shellLaunchOf(cmd.trim().split(/\s+/).filter(Boolean));
      if (hit) found.push({ line: l.line, model: hit.model });
    }
  }
  flush();
  return found;
}

// --- JS ---------------------------------------------------------------------

// The text with comments blanked (newlines kept), so a commented-out launch is not one.
function blankJsComments(text) {
  let out = "";
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === "\\") { out += text[i + 1] || ""; i++; } else if (c === quote) quote = null;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") { out += " "; i++; }
      if (i < text.length) out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
    } else {
      if (c === '"' || c === "'" || c === "`") quote = c;
      out += c;
    }
  }
  return out;
}

// Index just past the bracket that closes the one opened before <from>; strings are skipped.
function closeOf(text, from) {
  let depth = 1;
  let quote = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++; else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") {
      quote = c;
    } else if ("([{".includes(c)) {
      depth++;
    } else if (")]}".includes(c) && --depth === 0) {
      return i + 1;
    }
  }
  return text.length;
}

function stringElements(arrayText) {
  const out = [];
  const re = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m;
  while ((m = re.exec(arrayText)) !== null) out.push(m[2]);
  return out;
}

// Sorted [start, end) ranges of the string literals in comment-free <code>.
function stringRanges(code) {
  const ranges = [];
  let start = -1;
  let quote = null;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === "\\") i++; else if (c === quote) { ranges.push([start, i + 1]); quote = null; }
    } else if (c === '"' || c === "'" || c === "`") {
      quote = c;
      start = i;
    }
  }
  return ranges;
}

function jsLaunches(text) {
  const code = blankJsComments(text);
  const strings = stringRanges(code);
  const inString = (at) => strings.some(([s, e]) => at > s && at < e);
  const found = [];
  JS_LAUNCH_RE.lastIndex = 0;
  let m;
  while ((m = JS_LAUNCH_RE.exec(code)) !== null) {
    if (inString(m.index)) continue;
    const arrEnd = closeOf(code, m.index + m[0].length);
    const elems = stringElements(code.slice(m.index + m[0].length, arrEnd - 1));
    if (!elems.some((e) => PRINT_FLAGS.has(e))) continue;
    const callEnd = closeOf(code, code.indexOf("(", m.index) + 1);
    const model = elems.some(isModelFlag) || JS_MODEL_ENV_RE.test(code.slice(arrEnd, callEnd));
    found.push({ line: code.slice(0, m.index).split("\n").length, model });
  }
  return found;
}

// --- shared -----------------------------------------------------------------

// findLaunches(text, "sh" | "js") -> [{ line, model }] (1-based lines).
function findLaunches(text, kind) {
  return kind === "js" ? jsLaunches(String(text)) : shellLaunches(String(text));
}

function violationsOf(text, kind) {
  const raw = String(text).split("\n");
  const marked = (line) => MARKER_RE.test(raw[line - 1] || "") || (line > 1 && MARKER_RE.test(raw[line - 2] || ""));
  const lines = findLaunches(text, kind).filter((l) => !(l.model && marked(l.line))).map((l) => l.line);
  return [...new Set(lines)];
}

const kindOf = (rel) => (rel.endsWith(".js") ? "js" : "sh");

// tl3Files(root) -> paths relative to <root> (OS separator) of the .sh / .js files under tests/ that have a
// TL3- path segment, tests/lib excluded.
function tl3Files(root) {
  const out = [];
  const walk = (rel) => {
    for (const d of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = path.join(rel, d.name);
      if (d.isDirectory()) {
        if (child !== path.join("tests", "lib") && d.name !== "node_modules") walk(child);
      } else if (d.isFile() && /\.(sh|js)$/.test(d.name) && child.split(path.sep).some((s) => s.startsWith("TL3-"))) {
        out.push(child);
      }
    }
  };
  if (fs.existsSync(path.join(root, "tests"))) walk("tests");
  return out.sort();
}

// entryOf("tests/x/TL3-foo/main.sh") -> "tests/x/TL3-foo.sh"; a TL3- file outside such a dir is its own entry.
function entryOf(rel) {
  const segs = rel.split(/[\\/]/);
  const dirAt = segs.findIndex((s, i) => i < segs.length - 1 && s.startsWith("TL3-"));
  if (dirAt === -1) return segs.join("/");
  return segs.slice(0, dirAt + 1).join("/") + path.extname(rel);
}

function scanTree(root) {
  return tl3Files(root).map((rel) => {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    const kind = kindOf(rel);
    return { rel: rel.split(path.sep).join("/"), launches: findLaunches(text, kind), violations: violationsOf(text, kind) };
  });
}

function main(argv) {
  const [mode, root] = argv;
  if (!root || (mode !== "--violations" && mode !== "--entries")) {
    process.stderr.write("usage: tl3-launch-scan.js --violations <root> | --entries <root>\n");
    return 2;
  }
  const results = scanTree(path.resolve(root));
  const lines = mode === "--violations"
    ? results.flatMap((r) => r.violations.map((n) => `${r.rel}:${n}`))
    : [...new Set(results.filter((r) => r.launches.length > 0).map((r) => entryOf(r.rel)))].sort();
  if (lines.length > 0) process.stdout.write(lines.join("\n") + "\n");
  return 0;
}

module.exports = { findLaunches, violationsOf, tl3Files, entryOf };

if (require.main === module) process.exitCode = main(process.argv.slice(2));

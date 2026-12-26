"use strict";
// tests/lib/tl3-launch-scan.js — static scan for direct `claude -p` launches in every test file (#3243, #3333).
// A test launches through tl3_claude / spawnTl3 / spawnSyncTl3, so every direct launch is a violation and
// nothing permits one. Detection is lexical: a launch assembled in a variable, in eval or in an inline
// `node -e` script is not seen. Guard: tests/tests/tl3-launch-model-guard.js.
// CLI: --violations <root> -> "<rel>:<line>" per launch, "<rel>: ..." per unreadable file;
//      --entries <root> -> entry files with a launch.

const fs = require("node:fs");
const path = require("node:path");
const { parseShell } = require("../../bin/check-plans-dir-isolation/shell-lines.js");
const { lex, LexError, isP, matchClose } = require("../../bin/workflow/lib/test-diff-scope/js-lex");

const CLAUDE_TOKEN_RE = /(^|[^A-Za-z0-9_-])claude$/;
const PRINT_FLAGS = new Set(["-p", "--print"]);
const SPAWNERS = new Set(["spawn", "spawnSync", "execFile", "execFileSync"]);
// The launch shape in text the JS lexer cannot read; it may count a quoted mention, never miss a launch.
const UNLEXED_LAUNCH_RE = /\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*(["'`])claude\1\s*,\s*\[[^\]]*?(["'`])(?:-p|--print)\2/g;

// --- bash -------------------------------------------------------------------

// isShellLaunch(tokens) — one simple command's tokens are a `claude ... -p` launch.
function isShellLaunch(tokens) {
  const at = tokens.findIndex((t) => CLAUDE_TOKEN_RE.test(t));
  return at !== -1 && tokens.slice(at + 1).some((t) => PRINT_FLAGS.has(t));
}

function shellLaunches(text) {
  const found = [];
  let block = null;
  const flush = () => {
    if (block) for (const l of jsLaunches(block.text.join("\n"))) found.push({ line: block.start + l.line - 1 });
    block = null;
  };
  if (!text.includes("claude")) return found;
  for (const l of parseShell(text)) {
    if (l.heredoc) {
      if (!block) block = { start: l.line, text: [] };
      block.text.push(l.text);
      continue;
    }
    flush();
    if (l.comment) continue;
    for (const cmd of l.execCode.split(/&&|\|\||[;|&()`\n]/)) {
      if (isShellLaunch(cmd.trim().split(/\s+/).filter(Boolean))) found.push({ line: l.line });
    }
  }
  flush();
  return found;
}

// --- JS ---------------------------------------------------------------------

const strOf = (t) => {
  if (!t) return null;
  if (t.t === "str") return t.v;
  return t.t === "tpl" && t.parts.length === 1 ? t.parts[0] : null;
};

// launchesIn(toks) — the launches of a token list and of every template expression in it.
function launchesIn(toks) {
  const found = [];
  toks.forEach((t, i) => {
    if (t.t === "tpl") for (const p of t.parts) if (Array.isArray(p)) found.push(...launchesIn(p));
    if (t.t !== "id" || !SPAWNERS.has(t.v) || !isP(toks[i + 1], "(") || strOf(toks[i + 2]) !== "claude") return;
    if (!isP(toks[i + 3], ",") || !isP(toks[i + 4], "[")) return;
    if (toks.slice(i + 5, matchClose(toks, i + 4)).some((e) => PRINT_FLAGS.has(strOf(e)))) found.push({ line: t.line });
  });
  return found;
}

function jsLaunches(text) {
  if (!text.includes("claude")) return [];
  try {
    return launchesIn(lex(text));
  } catch (e) {
    if (!(e instanceof LexError)) throw e;
    return [...text.matchAll(UNLEXED_LAUNCH_RE)].map((m) => ({ line: text.slice(0, m.index).split("\n").length }));
  }
}

// --- shared -----------------------------------------------------------------

// findLaunches(text, "sh" | "js") -> [{ line }] (1-based lines).
function findLaunches(text, kind) {
  return kind === "js" ? jsLaunches(String(text)) : shellLaunches(String(text));
}

const violationsOf = (text, kind) => [...new Set(findLaunches(text, kind).map((l) => l.line))];

const kindOf = (rel) => (rel.endsWith(".js") ? "js" : "sh");

const SKIPPED_DIRS = new Set(["tests/lib", "tests/_archive"]);

// testFiles(root) -> "/"-separated paths relative to <root> of the .sh / .js files under tests/, except
// tests/lib, tests/_archive and node_modules.
function testFiles(root) {
  const out = [];
  const walk = (rel) => {
    for (const d of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${d.name}`;
      if (d.isDirectory()) {
        if (!SKIPPED_DIRS.has(child) && d.name !== "node_modules") walk(child);
      } else if (d.isFile() && /\.(sh|js)$/.test(d.name)) {
        out.push(child);
      }
    }
  };
  if (fs.existsSync(path.join(root, "tests"))) walk("tests");
  return out.sort();
}

// entryOf("tests/x/TL3-foo/main.sh") -> "tests/x/TL3-foo.sh"; a file outside such a dir is its own entry.
function entryOf(rel) {
  const segs = rel.split(/[\\/]/);
  const dirAt = segs.findIndex((s, i) => i < segs.length - 1 && s.startsWith("TL3-"));
  if (dirAt === -1) return segs.join("/");
  return segs.slice(0, dirAt + 1).join("/") + path.extname(rel);
}

// scanFile(root, rel) -> { rel, violations: [output line], launched }.
function scanFile(root, rel) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, rel), "utf8");
  } catch (e) {
    return { rel, violations: [`${rel}: cannot be read (${e.code || e.message})`], launched: false };
  }
  const lines = violationsOf(text, kindOf(rel));
  return { rel, violations: lines.map((n) => `${rel}:${n}`), launched: lines.length > 0 };
}

function main(argv) {
  const [mode, root] = argv;
  if (!root || (mode !== "--violations" && mode !== "--entries")) {
    process.stderr.write("usage: tl3-launch-scan.js --violations <root> | --entries <root>\n");
    return 2;
  }
  const top = path.resolve(root);
  const results = testFiles(top).map((rel) => scanFile(top, rel));
  const lines = mode === "--violations"
    ? results.flatMap((r) => r.violations)
    : [...new Set(results.filter((r) => r.launched).map((r) => entryOf(r.rel)))].sort();
  if (lines.length > 0) process.stdout.write(lines.join("\n") + "\n");
  return 0;
}

module.exports = { findLaunches, violationsOf, testFiles, entryOf };

if (require.main === module) process.exitCode = main(process.argv.slice(2));

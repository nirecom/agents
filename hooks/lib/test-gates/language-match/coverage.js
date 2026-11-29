"use strict";
// The reverse language judgment (#2685 S7): a code file whose covering tests (a Tests: token equal
// to the file or one of its ancestor directories, in the tests dir outside its support dirs) are
// all written in other languages, none of them declaring a valid test-lang-exception.
// coverage(paths, { root, source }) -> { ok, rows, error }; source "index" reads the staged tests,
// "worktree" the working tree (untracked tests count). Code no supported language takes is not a row.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const R = require("../registry");
const S = require("../source");
const { tokenLanguage } = require("../code-language");
const { headerTokens, langException } = require("./exception");
const { toWindowsPath } = require("../../branch-diff");

const MAX_BUFFER = 256 * 1024 * 1024;
const git = (root, args, input) => spawnSync("git", ["-C", root, ...args], { input, maxBuffer: MAX_BUFFER, windowsHide: true });
const failed = (r) => Boolean(r.error) || r.status === null;

const ancestors = (p) => p.split("/").map((_, i, a) => a.slice(0, a.length - i).join("/"));
const normalize = (t) => t.replace(/^\.\//, "").replace(/\/+$/, "");

// testFiles(root, needles, source) -> Map<rel, text> of the tests dir files holding a needle.
function testFiles(root, needles, source) {
  const layout = R.layoutFor(root);
  const dir = layout.dir || "tests";
  const support = new Set(layout.supportDirs || []);
  const args = ["grep", "-z", "-l", "-F", "-f", "-", source === "index" ? "--cached" : "--untracked"];
  const g = git(root, [...args, "--", `${dir}/`], needles.join("\n") + "\n");
  if (failed(g) || g.status > 1) throw new Error(`git grep failed: ${String(g.error || g.stderr || g.status).trim()}`);
  const rels = String(g.stdout).split("\0").filter((rel) => rel && !support.has(rel.slice(dir.length + 1).split("/")[0]) && R.match(rel));
  const out = new Map();
  if (source !== "index") {
    for (const rel of rels) {
      try { out.set(rel, fs.readFileSync(path.join(root, rel), "utf8")); } catch { /* gone from disk */ }
    }
    return out;
  }
  if (rels.length === 0) return out;
  const b = git(root, ["cat-file", "--batch"], rels.map((rel) => `:${rel}`).join("\n") + "\n");
  if (failed(b) || b.status !== 0) throw new Error(`git cat-file failed: ${String(b.error || b.stderr || b.status).trim()}`);
  let at = 0;
  for (const rel of rels) {
    const nl = b.stdout.indexOf(0x0a, at);
    const head = b.stdout.subarray(at, nl).toString("utf8").split(" ");
    at = nl + 1;
    if (head[1] !== "blob") continue;
    const size = Number(head[2]);
    out.set(rel, b.stdout.subarray(at, at + size).toString("utf8"));
    at += size + 1;
  }
  return out;
}

function coverage(paths, opts = {}) {
  const root = toWindowsPath(String(opts.root || "."));
  const source = opts.source === "index" ? "index" : "worktree";
  const code = [];
  for (const p of paths) {
    const lang = tokenLanguage(p, { root });
    if (lang) code.push({ path: p, lang });
  }
  if (code.length === 0) return { ok: true, rows: [] };
  let files;
  try {
    files = testFiles(root, [...new Set(code.flatMap((c) => ancestors(c.path)))], source);
  } catch (e) {
    return { ok: false, rows: [], error: e.message };
  }
  const tests = [...files].map(([rel, text]) => {
    const f = S.mem(rel, text);
    const ex = langException(f, rel);
    return { rel, id: R.match(rel).id, tokens: new Set(headerTokens(f, rel, "tests").map(normalize)), exempt: ex.ok && Boolean(ex.value) };
  });
  const order = R.reg().entries.map((e) => e.id);
  const rows = code.map((c) => {
    const keys = ancestors(c.path);
    const cov = tests.filter((t) => keys.some((k) => t.tokens.has(k)));
    const covered = order.filter((id) => cov.some((t) => t.id === id));
    let status = "no-tests";
    if (cov.length > 0) status = covered.includes(c.lang) || cov.some((t) => t.exempt) ? "ok" : "uncovered-language";
    return { path: c.path, lang: c.lang, covered, tests: cov.map((t) => t.rel).sort(), status };
  });
  return { ok: true, rows };
}

// highLine(row) — the gate's HIGH line of an uncovered-language row.
const highLine = (r) => `HIGH: ${r.path}: code language ${r.lang} is not among the languages (${r.covered.join(",")}) of its covering tests ${r.tests.join(", ")} code=TEST_LANGUAGE_UNCOVERED`;

module.exports = { coverage, highLine };

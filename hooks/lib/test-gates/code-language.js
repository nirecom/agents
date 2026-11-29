"use strict";
// The code language of a Tests: token (#2507 D7; was _trl_token_index in
// bin/lib/test-route-destination/language.sh): by codeLanguage.sourcePatterns on the basename,
// supported entries in table order; else, for an extensionless file read from the working
// tree, by the interpreter its shebang line names.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const R = require("./registry");
const { toWindowsPath } = require("../branch-diff");

// A registry glob as bash [[ == ]] reads it: `*` is any run, empty included.
const globRe = (g) => new RegExp(`^${g.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\S]*")}$`);

function supported() {
  return R.reg().entries.filter((e) => e.status === "supported");
}

// The shebang's command name: the first word's basename, past `env` and its options.
function shebangCommand(file) {
  let text;
  try {
    if (!fs.statSync(file).isFile()) return "";
    fs.accessSync(file, fs.constants.R_OK);
    text = fs.readFileSync(file, "latin1");
  } catch {
    return "";
  }
  const nl = text.indexOf("\n");
  const first = (nl === -1 ? text : text.slice(0, nl)).replace(/\r$/, "");
  if (!first.startsWith("#!")) return "";
  const words = first.slice(2).split(/[ \t\n]+/).filter(Boolean);
  const base = (w) => (w === undefined ? "" : w.slice(w.lastIndexOf("/") + 1));
  let cmd = base(words[0]);
  if (cmd === "env") {
    let w = 1;
    while (w < words.length && (words[w].startsWith("-") || words[w].includes("="))) w += 1;
    cmd = base(words[w]);
  }
  return cmd;
}

// tokenLanguage(token, { root }) -> the entry id of the token's code language, or null.
function tokenLanguage(token, opts = {}) {
  const t = String(token);
  const name = t.slice(t.lastIndexOf("/") + 1);
  const entries = supported();
  for (const e of entries) {
    const pats = (e.codeLanguage && e.codeLanguage.sourcePatterns) || [];
    if (pats.some((p) => globRe(p).test(name))) return e.id;
  }
  if (name.includes(".")) return null;
  const file = opts.root ? path.join(toWindowsPath(String(opts.root)), t) : toWindowsPath(t);
  const cmd = shebangCommand(file);
  if (!cmd) return null;
  for (const e of entries) {
    if (((e.codeLanguage && e.codeLanguage.shebangInterpreters) || []).includes(cmd)) return e.id;
  }
  return null;
}

const rootDir = (root) => (root ? toWindowsPath(String(root)) : process.cwd());

// The tracked paths under root, one ls-files run per root and index state; null when git fails.
const trackedCache = new Map();
function trackedUnder(root) {
  const dir = rootDir(root);
  let stamp;
  try {
    stamp = String(fs.statSync(path.join(dir, ".git", "index")).mtimeMs);
  } catch {
    stamp = "";
  }
  const hit = trackedCache.get(dir);
  if (hit && hit.stamp === stamp) return hit.files;
  const r = spawnSync("git", ["-C", dir, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const list = r.status === 0 && !r.error ? r.stdout.split("\0").filter(Boolean) : null;
  const files = list && { list, set: new Set(list), dirs: new Map() };
  trackedCache.set(dir, { stamp, files });
  return files;
}

// tokenLanguages(token, { root }) -> the languages of a tracked file, or the union over the
// tracked files under a directory token, in registry id order; [] otherwise.
function tokenLanguages(token, opts = {}) {
  const t = String(token).replace(/\/+$/, "");
  const files = t ? trackedUnder(opts.root) : null;
  if (!files) return [];
  if (files.set.has(t)) {
    const one = tokenLanguage(t, opts);
    return one ? [one] : [];
  }
  if (files.dirs.has(t)) return [...files.dirs.get(t)];
  const prefix = `${t}/`;
  const found = new Set();
  for (const f of files.list) {
    if (!f.startsWith(prefix)) continue;
    const id = tokenLanguage(f, opts);
    if (id) found.add(id);
  }
  const ids = supported().map((e) => e.id).filter((id) => found.has(id));
  files.dirs.set(t, ids);
  return [...ids];
}

// classifyPath(rel, { root }) -> "supported:<id>", "unsupported" (an unsupportedCodeLanguages
// glob fits the basename, or line 1 is a shebang no supported entry takes) or "non-code".
function classifyPath(rel, opts = {}) {
  const t = String(rel);
  const id = tokenLanguage(t, opts);
  if (id) return `supported:${id}`;
  const name = t.slice(t.lastIndexOf("/") + 1);
  const list = R.reg().unsupportedCodeLanguages || [];
  if (list.some((u) => (u.sourcePatterns || []).some((p) => globRe(p).test(name)))) return "unsupported";
  const file = opts.root ? path.join(rootDir(opts.root), t) : toWindowsPath(t);
  try {
    if (!fs.statSync(file).isFile()) return "non-code";
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(2);
    const n = fs.readSync(fd, buf, 0, 2, 0);
    fs.closeSync(fd);
    return n === 2 && buf.toString("latin1") === "#!" ? "unsupported" : "non-code";
  } catch {
    return "non-code";
  }
}

module.exports = { tokenLanguage, tokenLanguages, classifyPath, globRe };

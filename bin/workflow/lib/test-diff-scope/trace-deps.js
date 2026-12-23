"use strict";

const fs = require("fs");
const path = require("path");
const { NODE_IMPLICIT, kindOf } = require(path.join(__dirname, "profiles"));
const { candidates } = require(path.join(__dirname, "values"));
const { analyzeJs } = require(path.join(__dirname, "syntax-js"));
const { analyzeBash } = require(path.join(__dirname, "syntax-bash"));

const LIMIT = 2000;
const TEXT_PATH = /[A-Za-z0-9_.@~+-]*(?:\/[A-Za-z0-9_.@~+-]+)+/g;
const REQUIRE_SUFFIXES = ["", ".js", ".json", "/index.js"];

function header(text) {
  for (const line of text.split(/\r?\n/).slice(0, 15)) {
    const m = /^\s*(?:#|\/\/)\s*Tests:\s*(.*)$/.exec(line);
    if (m) return m[1];
  }
  return null;
}

class Tracer {
  constructor(repo, state, deadline) {
    this.repo = repo;
    this.realRepo = fs.realpathSync(repo);
    this.state = state;
    this.deadline = deadline;
    this.deps = new Set();
    this.queue = [];
    this.errors = [];
    this.funcs = new Set();
    this.calls = [];
    this.cwds = new Set();
    this.refs = [];
  }

  kind(rel) {
    // Repo paths are POSIX: a backslash string (a sed pattern) would resolve to the root on Windows.
    if (rel === ".git" || rel.startsWith(".git/") || rel.includes("\\")) return null;
    try {
      const st = fs.statSync(path.join(this.repo, rel));
      if (st.isFile()) return "file";
      if (st.isDirectory()) return "dir";
    } catch {
      /* not in the working tree */
    }
    if (this.state.baseFiles.has(rel)) return "file";
    return this.state.baseDirs.has(rel) || rel === "" ? "dir" : null;
  }

  listDir(rel) {
    const out = new Set([...this.state.baseFiles].filter((f) => rel === "" || f.startsWith(`${rel}/`)));
    const walk = (dir) => {
      let entries;
      try {
        entries = fs.readdirSync(path.join(this.repo, dir), { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.size > LIMIT || e.name === ".git") continue;
        const child = dir === "" ? e.name : `${dir}/${e.name}`;
        if (e.isDirectory()) walk(child);
        else out.add(child);
      }
    };
    walk(rel);
    return [...out];
  }

  add(rel, follow) {
    if (this.deps.has(rel)) return;
    this.deps.add(rel);
    if (this.deps.size === LIMIT + 1) this.errors.push(`more than ${LIMIT} dependency files`);
    if (follow) this.queue.push(rel);
  }

  addPath(rel, dirOk) {
    const k = this.kind(rel);
    if (k === "file") this.add(rel, true);
    // The repo root is a base (git -C, a cwd), not a target: listing it makes every test depend on every file.
    else if (k === "dir" && dirOk && rel !== "") for (const f of this.listDir(rel)) this.add(f, true);
    return k;
  }

  addGlob(rel) {
    const dir = rel.slice(0, Math.max(rel.lastIndexOf("/", rel.search(/[*?]/)), 0));
    if (this.kind(dir) !== "dir") return;
    const body = rel.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
    const re = new RegExp(`^${body}(/|$)`);
    for (const f of this.listDir(dir)) if (re.test(f)) this.add(f, true);
  }

  addValue({ v, dirOk, bare }, fromDir) {
    const glob = v.search(/[*?]/);
    // A bare-name glob counts only when the shell expands it (unquoted): a quoted one is mostly a pattern.
    const wild = dirOk && glob >= 0 && (bare || v.lastIndexOf("/", glob) >= 0);
    for (const rel of candidates(v, fromDir)) {
      if (wild) this.addGlob(rel);
      else this.addPath(rel, dirOk);
    }
  }

  // The working directory is process-wide, so every ref is also resolved against every cd target, whatever
  // the order: an extra base can only add dependencies.
  addRef(ref, fromDir) {
    this.refs.push(ref);
    for (const base of [fromDir, ...this.cwds]) this.addValue(ref, base);
  }

  addCwd(v, fromDir) {
    for (const base of [fromDir, ...this.cwds]) {
      for (const dir of candidates(v, base)) {
        if (this.cwds.has(dir) || this.kind(dir) !== "dir") continue;
        this.cwds.add(dir);
        for (const ref of this.refs) this.addValue(ref, dir);
      }
    }
  }

  addRequire(spec, fromDir, rel, line) {
    for (const cand of candidates(spec, fromDir).slice(0, 1)) {
      const hit = REQUIRE_SUFFIXES.map((s) => cand + s).find((c) => this.kind(c) === "file");
      if (hit) { this.add(hit, true); return; }
    }
    this.errors.push(`require of a file that does not exist: ${spec} (${rel} line ${line})`);
  }

  start(testRel) {
    const text = this.read(testRel);
    if (text === null) return;
    const h = header(text);
    if (h === null) { this.errors.push("no # Tests: header"); return; }
    const named = h.split(/[\s,]+/).map((t) => t.replace(/^[`'"(]+|[`'")]+$/g, "")).filter(Boolean);
    const kinds = named.map((t) => this.addPath(t.replace(/\/$/, ""), true));
    if (kinds.every((k) => k === null)) {
      this.errors.push("the # Tests: header names no existing repo path");
      return;
    }
    this.add(testRel, true);
    const dir = path.posix.dirname(testRel);
    const fixture = path.posix.basename(dir).startsWith("feature-") ? dir
      : path.posix.join(dir, path.posix.basename(testRel).replace(/\..*$/, ""));
    if (this.kind(fixture) === "dir") this.addPath(fixture, true);
    if (kindOf(testRel, text.split("\n", 1)[0]) === "js") {
      for (const f of NODE_IMPLICIT) if (this.kind(f) === "file") this.add(f, false);
    }
  }

  read(rel) {
    const abs = path.join(this.repo, rel);
    try {
      const real = fs.realpathSync(abs);
      if (real !== this.realRepo && !real.startsWith(this.realRepo + path.sep)) {
        this.errors.push(`symlink out of the repo: ${rel}`);
        return null;
      }
      return fs.readFileSync(abs, "utf8");
    } catch (e) {
      this.errors.push(`cannot read ${rel}: ${e.code || e.message}`);
      return null;
    }
  }

  visit(rel) {
    let isFile;
    try {
      isFile = fs.statSync(path.join(this.repo, rel)).isFile();
    } catch {
      return;
    }
    if (!isFile) return;
    const text = this.read(rel);
    if (text === null) return;
    const kind = kindOf(rel, text.split("\n", 1)[0]);
    const dir = path.posix.dirname(rel);
    if (kind === null) { this.errors.push(`unsupported file kind: ${rel}`); return; }
    if (kind === "text") {
      for (const m of text.matchAll(TEXT_PATH)) this.addRef({ v: m[0], dirOk: false }, dir);
      return;
    }
    let r;
    try {
      r = kind === "js" ? analyzeJs(text, rel) : analyzeBash(text, rel);
    } catch (e) {
      this.errors.push(`cannot parse ${rel}: ${e.message}`);
      return;
    }
    this.errors.push(...r.errors);
    for (const q of r.requires || []) this.addRequire(q.spec, dir, rel, q.line);
    for (const ref of r.refs) this.addRef(ref, dir);
    for (const c of r.cwds) this.addCwd(c, dir);
    for (const f of r.funcs || []) this.funcs.add(f);
    this.calls.push(...(r.calls || []));
  }

  run(testRel) {
    this.start(testRel);
    while (this.queue.length > 0 && this.deps.size <= LIMIT) {
      if (Date.now() > this.deadline) { this.errors.push("dependency trace timed out"); break; }
      this.visit(this.queue.shift());
    }
    const c = this.calls.find((x) => !this.funcs.has(x.name));
    if (c) this.errors.push(`${c.name} is not on the command allowlist (${c.file} line ${c.line})`);
    return { deps: this.deps, errors: this.errors };
  }
}

function traceDeps(repo, state, testRel, deadline) {
  return new Tracer(repo, state, deadline).run(testRel);
}

module.exports = { traceDeps, header };

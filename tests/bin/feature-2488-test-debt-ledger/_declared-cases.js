"use strict";
// Private helper of ../feature-2488-test-debt-ledger.js: rowViolations(repo, entries) reads the test files
// the ledger rows name and answers every row whose path or case is not real. A case is real when its name is
// declared in the test file, in the files of its <stem>/ folder, or in a file one of those sources or requires.
// A joined name also needs each later part nested (by indentation) directly in the earlier one.
const fs = require("node:fs");
const path = require("node:path");
const { pytestParametrized } = require("./_pytest-params");

const FIX = "remove the row, or correct its case name";
const EXT_RE = /\.(Tests\.ps1|sh|js|py)$/;
const DQ = String.raw`"(?:[^"\\]|\\.)*"`;
const SQ = String.raw`'(?:[^'\\]|\\.)*'`;
const BT = "`(?:[^`\\\\]|\\\\.)*`";
const WILD = "\u0000";

// Per language: the declaration at the start of a line (so a commented-out one never counts), block comments
// to drop first, how a literal becomes a template (WILD for a value known only at run time), the separator
// that joins nested names, the lines that end an open block (edge), the declarations that open one (group),
// and the files it loads.
const LANGS = {
  sh: {
    decl: new RegExp(String.raw`^[ \t]*case_begin[ \t]+(${DQ}|'[^']*'|[^\s"'#;]+)`, "gm"),
    template: (s) => (s[0] === "'" ? s.slice(1, -1) : s.replace(/^"|"$/g, "").replace(/\$\([^)]*\)|\$\{[^}]*\}|\$\w+/g, WILD).replace(/\\(.)/g, "$1")),
    sep: null,
    loads: (text) => [...text.matchAll(/^[ \t]*(?:\.|source)[ \t]+.*?([\w.-]+(?:\/[\w.-]+)*\.sh)["']?[ \t]*(?:$|[;|&#])/gm)].map((m) => m[1]),
  },
  js: {
    block: /^[ \t]*\/\*[\s\S]*?\*\//gm,
    decl: new RegExp(String.raw`^[ \t]*(?:await[ \t]+)?(?:caseBegin|test|it|describe|suite|xfail)(?:\.\w+)?\([ \t]*(${DQ}|${SQ}|${BT})`, "gm"),
    template: (s) => (s[0] === "`" ? s.replace(/\$\{[^}]*\}/g, WILD) : s).slice(1, -1).replace(/\\(.)/g, "$1"),
    sep: " > ",
    edge: /^(?:\}|(?:await\s+)?(?:describe|suite|test|it|caseBegin|xfail)\b|(?:async\s+)?function\b)/,
    group: /^(?:await\s+)?(?:describe|suite|test|it)\b/,
    loads: (text) => [...text.replace(/^[ \t]*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gm, "").matchAll(/\brequire\([ \t]*["'](\.{1,2}\/[^"']+)["'][ \t]*\)/g)].map((m) => m[1]),
  },
  ps1: {
    block: /<#[\s\S]*?#>/g,
    decl: /^[ \t]*(?:Describe|Context|It)[ \t]+(?:-Name[ \t]+)?("(?:[^"`]|`.|"")*"|'(?:[^']|'')*')/gm,
    template: (s) => (s[0] === "'" ? s.slice(1, -1).replace(/''/g, "'")
      : s.slice(1, -1).replace(/(?<!`)\$\([^)]*\)|(?<!`)\$\{[^}]*\}|(?<!`)\$\w+/g, WILD).replace(/`(.)/g, "$1").replace(/""/g, '"'))
      .replace(/<\w+>/g, WILD),
    sep: ".",
    edge: /^(?:\}|(?:Describe|Context|It|function)\b)/,
    group: /^(?:Describe|Context)\b/,
    loads: () => [],
  },
  py: {
    block: /^[ \t]*("""|''')[\s\S]*?\1/gm,
    decl: /^[ \t]*(?:async[ \t]+)?(?:def[ \t]+(?=test_)|class[ \t]+(?=Test))(\w+)/gm,
    template: (s) => s,
    sep: "::",
    edge: /^(?:(?:async\s+)?def|class)\b/,
    loads: () => [],
  },
};
const langOf = (file) => LANGS[(/\.(sh|js|ps1|py)$/.exec(file) || [])[1]];
const isFile = (f) => Boolean(fs.statSync(f, { throwIfNoEntry: false })?.isFile());

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const p = path.join(dir, ent.name);
    return ent.isDirectory() ? filesUnder(p) : [p];
  });
}

// unitFiles(repo, rel) — the test file, its <stem>/ files, and what they load, followed to the end. The test
// harness is left out: its own names are not this file's cases.
function unitFiles(repo, rel) {
  const abs = path.join(repo, rel);
  const stem = abs.replace(EXT_RE, "");
  const queue = [abs].concat(stem !== abs && fs.statSync(stem, { throwIfNoEntry: false })?.isDirectory() ? filesUnder(stem) : []);
  const seen = new Set();
  while (queue.length) {
    const file = queue.shift();
    const lang = langOf(file);
    if (seen.has(file) || !lang) continue;
    seen.add(file);
    for (const spec of lang.loads(fs.readFileSync(file, "utf8"))) {
      const from = path.resolve(path.dirname(file), spec);
      const hit = [from, `${from}.js`, path.join(repo, spec)].find(isFile);
      const inTests = hit && path.relative(path.join(repo, "tests"), hit).replace(/\\/g, "/");
      if (hit && !/^(\.\.\/|lib\/)/.test(inTests)) queue.push(hit);
    }
  }
  return [...seen];
}

const readSource = (file) => {
  const lang = langOf(file);
  const text = fs.readFileSync(file, "utf8");
  return lang.block ? text.replace(lang.block, "") : text;
};

// toPattern(lang, literal) — null for a name with nothing fixed in it, which would match any case.
function toPattern(lang, literal) {
  const n = lang.template(literal);
  if (!/[\p{L}\p{N}]/u.test(n.split(WILD).join(""))) return null;
  return new RegExp(`^${n.split(WILD).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`, "su");
}

// parseFile(file) — the file's declarations, each with the declaration that directly encloses it. In pytest
// only module-level names and members of Test classes are collected, so anything inside another block is dropped.
function parseFile(file) {
  const lang = langOf(file);
  const text = readSource(file);
  const byLine = new Map([...text.matchAll(lang.decl)].map((m) => [m.index, m]));
  const isPy = lang === LANGS.py;
  const out = [];
  const open = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    const at = offset;
    offset += line.length + 1;
    const m = byLine.get(at);
    const code = line.trimStart();
    if (!m && !lang.edge?.test(code)) continue;
    const indent = line.length - code.length;
    while (open.length && open[open.length - 1].indent >= indent) open.pop();
    const parent = open[open.length - 1] || null;
    const entry = { indent, parent, re: m ? toPattern(lang, m[1]) : null, at };
    if (isPy) {
      const live = Boolean(m) && (!parent || parent.isClass);
      entry.isClass = live && /^class\b/.test(code);
      open.push(entry);
      if (live) out.push(entry);
    } else if (m) {
      out.push(entry);
      if (lang.group?.test(code)) open.push(entry);
    }
  }
  return out;
}

// matches(name, decls, lang) — the declarations that can end `name`, either alone or as a nested chain joined
// by the separator. Every separator position is tried, because a part may itself hold the separator. A pytest
// chain must start at module level.
function matches(name, decls, lang) {
  const known = (s) => decls.filter((d) => d.re?.test(s));
  const { sep } = lang;
  if (sep === null) return known(name);
  const starts = [{ at: 0, prev: null }];
  const last = [];
  for (let end = 1; end <= name.length; end++) {
    if (end < name.length && !name.startsWith(sep, end)) continue;
    for (const { at, prev } of starts.filter((s) => s.at < end)) {
      for (const d of known(name.slice(at, end))) {
        if (prev ? d.parent !== prev : lang === LANGS.py && d.parent) continue;
        if (end === name.length) last.push(d);
        else starts.push({ at: end + sep.length, prev: d });
      }
    }
  }
  return last;
}

// rowViolations(repo, entries) -> [message], one per row that breaks a rule.
function rowViolations(repo, entries) {
  const cache = new Map();
  const unitOf = (rel) => {
    if (!cache.has(rel)) {
      const files = unitFiles(repo, rel);
      const decls = files.flatMap((f) => parseFile(f).map((d) => Object.assign(d, { file: f })));
      const parametrized = rel.endsWith(".py") ? pytestParametrized(repo, rel, files, readSource) : null;
      cache.set(rel, { decls, parametrized });
    }
    return cache.get(rel);
  };
  const isCase = (rel, name) => {
    const lang = langOf(rel);
    if (!lang) return false;
    const { decls, parametrized } = unitOf(rel);
    if (matches(name, decls, lang).length) return true;
    if (!parametrized) return false;
    const base = name.replace(/\[.*\]$/s, "");
    return base !== name && matches(base, decls, lang).some(parametrized);
  };
  const reasonOf = (e) => {
    // A long row counts any file under tests/; the other kinds are keyed by the unit run-all runs.
    const shape = e.kind === "long" ? /^tests\/[^/]+\/.+$/ : /^tests\/[^/]+\/[^/]+$/;
    if (!shape.test(e.path)) return "not a top-level tests/<category>/<file> unit";
    if (!isFile(path.join(repo, e.path))) return "no such file";
    if (e.case === "(file)") return null;
    const isPy = e.path.endsWith(".py");
    if (isPy && !e.case.startsWith(`${e.path}::`)) return "no such case";
    return isCase(e.path, isPy ? e.case.slice(e.path.length + 2) : e.case) ? null : "no such case";
  };
  return entries.flatMap((e) => {
    const why = reasonOf(e);
    return why ? [`${e.kind} ${e.node} ${e.path} | ${e.case}: ${why} — ${FIX}`] : [];
  });
}

module.exports = { rowViolations };

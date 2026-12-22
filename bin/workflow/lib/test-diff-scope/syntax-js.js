"use strict";

const path = require("path");
const { lex, OPEN, isP, isId, matchClose, splitTop, exprEnd } = require(path.join(__dirname, "js-lex"));
const { commandProblem, moduleKind, reachesRoot } = require(path.join(__dirname, "profiles"));

// fs methods that walk a directory: handed the repo root, they see files the trace never lists.
const WALKERS = new Set(["readdir", "readdirSync", "opendir", "opendirSync", "cp", "cpSync", "glob", "globSync"]);
const { S, U, TMP, concat, joinPaths, dirnameOf, fileVirtual } = require(path.join(__dirname, "values"));

const ASSIGN_OPS = new Set(["=", "+=", "-=", "||=", "&&=", "??="]);
const LITERAL_IDS = new Set(["true", "false", "null", "undefined", "this"]);
const LIT = { k: "lit" };
const afterDot = (toks, i) => isP(toks[i - 1], ".") || isP(toks[i - 1], "?.");
const isFileModule = (v) => v.k === "mod" && v.file;

class Analysis {
  constructor(rel) {
    this.file = rel;
    this.dir = path.posix.dirname(rel);
    this.env = new Map();
    this.refs = [];
    this.requires = [];
    this.errors = [];
    this.cwds = [];
  }

  chdir(toks, open, close) {
    const [dir] = this.items(toks, open, close);
    if (dir && dir.k === "s") this.cwds.push(dir.v);
    else if (!dir || dir.k !== "tmp") this.fail("process.chdir to a value the analyzer cannot resolve", toks[open].line);
  }

  fail(msg, line) { this.errors.push(`${msg} (${this.file} line ${line})`); }

  module(spec, line) {
    const m = moduleKind(spec);
    if (m.kind === "file") { this.requires.push({ spec, line }); return { k: "opaque" }; }
    if (m.kind === "unlisted") { this.fail(`require of a module not on the allowlist: ${spec}`, line); return U(spec); }
    return { k: "mod", name: m.name, member: [], file: m.kind === "file-module" };
  }

  member(v, name) {
    if (v.k === "process") return name === "execPath" ? S("node") : U(`process.${name}`);
    if (isFileModule(v)) return { ...v, member: [...v.member, name] };
    if (v.k === "mod" && v.member.length === 0) return { k: "fn", mod: v.name, name };
    return U(name);
  }

  call(v, args, line) {
    if (v.k === "fn" && v.mod === "path") {
      if (v.name === "join" || v.name === "resolve") return joinPaths(args, v.name === "resolve");
      if (v.name === "dirname") return args[0] ? dirnameOf(args[0]) : U("dirname");
      if (v.name === "normalize") return args[0] || U("normalize");
    }
    if (v.k === "fn" && v.mod === "os" && v.name === "tmpdir") return TMP;
    if (isFileModule(v)) return this.fileCall(v, args, line);
    return U("call");
  }

  staticArgs(vals, sink) {
    for (const v of vals) {
      if (v.k === "s") sink.push(v.v);
      else if (v.k === "arr" || v.k === "obj") { if (!this.staticArgs(v.items, sink)) return false; }
      else if (!["tmp", "lit", "fd"].includes(v.k)) return false;
    }
    return true;
  }

  fileCall(v, args, line) {
    const label = [v.name, ...v.member].join(".");
    const method = v.member[v.member.length - 1] || "";
    if (v.name === "vm" || v.name === "module") { this.fail(`${label} call`, line); return U(label); }
    const strings = [];
    if (!this.staticArgs(args, strings)) { this.fail(`${label}: dynamic argument`, line); return U(label); }
    for (const s of strings) this.refs.push({ v: s, dirOk: true, line });
    if (WALKERS.has(method) && strings.some((s) => s.startsWith("*") || reachesRoot(s))) {
      this.fail(`${label} over the repo root`, line);
    }
    if (v.name === "child_process") {
      const problem = this.commandOf(method, args);
      if (problem) this.fail(`${label}: ${problem}`, line);
    }
    return method === "openSync" || method === "open" ? { k: "fd" } : U(label);
  }

  commandOf(method, args) {
    if (method === "fork") return null;
    if ((method === "exec" || method === "execSync") && args[0] && args[0].k === "s") {
      if (/[|;&$<>`(){}]/.test(args[0].v)) return "shell command string";
      const [name, ...rest] = args[0].v.trim().split(/\s+/);
      return commandProblem(name, rest.map(S));
    }
    if (!["spawn", "spawnSync", "execFile", "execFileSync"].includes(method) || !args[0] || args[0].k !== "s") {
      return "process launch the analyzer cannot follow";
    }
    return commandProblem(args[0].v, args[1] && args[1].k === "arr" ? args[1].items : []);
  }

  evalRange(toks, a, b, allowEscape) {
    if (a >= b) return U("empty");
    for (const [s, e] of splitTop(toks, a, b, "+")) {
      for (let i = s; i < e; i++) {
        const t = toks[i];
        if (t.t === "punc" && OPEN[t.v]) { i = matchClose(toks, i); continue; }
        if (t.t === "punc" && !["+", ".", "?."].includes(t.v)) { this.scan(toks, a, b); return U("expression"); }
      }
    }
    const parts = splitTop(toks, a, b, "+");
    const vals = parts.map(([s, e]) => this.operand(toks, s, e, allowEscape && parts.length === 1));
    return vals.length === 1 ? vals[0] : concat(vals);
  }

  operand(toks, a, b, allowEscape) {
    const r = this.chain(toks, a, b, allowEscape);
    if (r.next < b) { this.scan(toks, r.next, b); return U("expression"); }
    return r.value;
  }

  items(toks, open, close) {
    return splitTop(toks, open + 1, close, ",").map(([s, e]) => {
      if (isP(toks[s], "...")) return this.evalRange(toks, s + 1, e, false);
      if (toks[open].v === "{" && isP(toks[s + 1], ":")) return this.evalRange(toks, s + 2, e, false);
      if (toks[open].v === "{" && e === s + 1 && isId(toks[s])) return this.operand(toks, s, e, false);
      return this.evalRange(toks, s, e, false);
    });
  }

  base(toks, i, b) {
    const t = toks[i];
    const call = isP(toks[i + 1], "(");
    if (isId(t, "new")) return isId(toks[i + 1], "Function") ? this.base(toks, i + 1, b) : this.chain(toks, i + 1, b, false);
    if (isId(t, "eval") || isId(t, "Function")) { this.fail(t.v === "eval" ? "eval" : "new Function", t.line); return { value: U(t.v), next: i + 1 }; }
    if ((isId(t, "require") || isId(t, "import")) && call) {
      const close = matchClose(toks, i + 1);
      const first = splitTop(toks, i + 2, close, ",")[0] || [close, close];
      const spec = this.evalRange(toks, first[0], first[1], false);
      if (spec.k === "s") return { value: this.module(spec.v, t.line), next: close + 1 };
      this.fail(`${t.v} of a value the analyzer cannot resolve`, t.line);
      return { value: U(t.v), next: close + 1 };
    }
    if (isId(t, "require") && !isP(toks[i + 1], ".")) { this.fail("require used as a value", t.line); return { value: U("require"), next: i + 1 }; }
    if (isId(t, "__dirname")) return { value: S(fileVirtual(this.dir)), next: i + 1 };
    if (isId(t, "__filename")) return { value: S(fileVirtual(this.file)), next: i + 1 };
    if (isId(t, "process")) return { value: { k: "process" }, next: i + 1 };
    if (isId(t) && LITERAL_IDS.has(t.v)) return { value: LIT, next: i + 1 };
    if (isId(t)) return { value: this.env.has(t.v) ? this.env.get(t.v) : U(t.v), next: i + 1 };
    if (t.t === "str") return { value: S(t.v), next: i + 1 };
    if (t.t === "num" || t.t === "regex") return { value: LIT, next: i + 1 };
    if (t.t === "tpl") {
      return { value: concat(t.parts.map((p) => (typeof p === "string" ? S(p) : this.evalRange(p, 0, p.length, false)))), next: i + 1 };
    }
    if (isP(t, "(") || isP(t, "[") || isP(t, "{")) {
      const close = matchClose(toks, i);
      if (isP(toks[close + 1], "=>")) return { value: U("function"), next: i };
      if (t.v === "(") return { value: this.evalRange(toks, i + 1, close, false), next: close + 1 };
      return { value: { k: t.v === "[" ? "arr" : "obj", items: this.items(toks, i, close) }, next: close + 1 };
    }
    return { value: U("expression"), next: i };
  }

  chain(toks, i, b, allowEscape) {
    const line = toks[i].line;
    let { value, next: j } = this.base(toks, i, b);
    if (j === i) return { value, next: j };
    while (j < b) {
      if ((isP(toks[j], ".") || isP(toks[j], "?.")) && isId(toks[j + 1])) {
        value = this.member(value, toks[j + 1].v);
        j += 2;
      } else if (isP(toks[j], "[")) {
        const close = matchClose(toks, j);
        this.evalRange(toks, j + 1, close, false);
        if (isFileModule(value)) this.fail(`computed member of ${value.name}`, line);
        value = U("computed member");
        j = close + 1;
      } else if (isP(toks[j], "(")) {
        const close = matchClose(toks, j);
        value = this.call(value, this.items(toks, j, close), line);
        j = close + 1;
      } else break;
    }
    if (isFileModule(value) && !allowEscape) this.fail(`${[value.name, ...value.member].join(".")} value passed on`, line);
    return { value, next: j };
  }

  declare(toks, i, b) {
    let j = i + 1;
    let names = [];
    if (isId(toks[j])) { names = [{ name: toks[j].v, key: null }]; j++; }
    else if (isP(toks[j], "{") || isP(toks[j], "[")) {
      const close = matchClose(toks, j);
      const destructure = toks[j].v === "{";
      names = splitTop(toks, j + 1, close, ",").map(([s]) => {
        const alias = isP(toks[s + 1], ":") ? toks[s + 2] : toks[isP(toks[s], "...") ? s + 1 : s];
        return { name: alias && alias.v, key: destructure && isId(toks[s]) ? toks[s].v : null };
      });
      j = close + 1;
    }
    if (!isP(toks[j], "=")) { for (const n of names) this.env.set(n.name, U("declared")); return j; }
    const end = exprEnd(toks, j + 1, b);
    const value = this.evalRange(toks, j + 1, end, true);
    for (const n of names) this.env.set(n.name, n.key === null ? (names.length === 1 ? value : U("pattern")) : this.member(value, n.key));
    return isP(toks[end], ",") ? this.declare(toks, end, b) : end;
  }

  scan(toks, a, b) {
    let i = a;
    while (i < b) {
      const t = toks[i];
      if (t.t === "tpl") { for (const p of t.parts) if (typeof p !== "string") this.scan(p, 0, p.length); i++; continue; }
      if (!isId(t) || afterDot(toks, i)) { i++; continue; }
      if (t.v === "process" && isP(toks[i + 1], ".") && isId(toks[i + 2], "chdir") && isP(toks[i + 3], "(")) {
        const close = matchClose(toks, i + 3);
        this.chdir(toks, i + 3, close);
        i = close + 1;
        continue;
      }
      if (["const", "let", "var"].includes(t.v)) { i = Math.max(i + 1, this.declare(toks, i, b)); continue; }
      if ((t.v === "import" || t.v === "from") && toks[i + 1] && toks[i + 1].t === "str") {
        const m = this.module(toks[i + 1].v, t.line);
        if (isFileModule(m)) this.fail(`ES module import of ${m.name}`, t.line);
        i += 2;
        continue;
      }
      if (isP(toks[i + 1], ":") && (isP(toks[i - 1], "{") || isP(toks[i - 1], ","))) { i++; continue; }
      if (this.env.has(t.v) && toks[i + 1] && toks[i + 1].t === "punc" && ASSIGN_OPS.has(toks[i + 1].v)) {
        this.env.set(t.v, U("reassigned"));
        i++;
        continue;
      }
      if (["require", "import", "eval", "Function", "new"].includes(t.v) || this.env.has(t.v)) {
        i = Math.max(i + 1, this.chain(toks, i, b, false).next);
        continue;
      }
      i++;
    }
  }
}

function strays(toks, out) {
  for (const t of toks) {
    if (t.t === "str") out.push({ v: t.v, dirOk: false, line: t.line });
    if (t.t === "tpl") for (const p of t.parts) if (typeof p !== "string") strays(p, out);
  }
  return out;
}

function analyzeJs(src, rel) {
  const a = new Analysis(rel);
  const toks = lex(src);
  a.scan(toks, 0, toks.length);
  return { refs: strays(toks, []).concat(a.refs), requires: a.requires, errors: a.errors, cwds: a.cwds };
}

module.exports = { analyzeJs };

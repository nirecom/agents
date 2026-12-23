"use strict";

const path = require("path");
const { parse, ASSIGN, DECLARE } = require(path.join(__dirname, "bash-parse"));
const { NON_REFERENCE, commandProblem, isListedCommand } = require(path.join(__dirname, "profiles"));
const { S, U, TMP, concat, dirnameOf, fileVirtual } = require(path.join(__dirname, "values"));

const TMP_MAKERS = new Set(["mktemp", "make_tmp"]);

function globRegex(glob) {
  const body = glob.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${body}$`, "s");
}

class BashAnalysis {
  constructor(rel) {
    this.file = rel;
    this.dir = path.posix.dirname(rel);
    this.env = new Map();
    this.count = new Map();
    this.refs = [];
    this.errors = [];
    this.funcs = [];
    this.calls = [];
    this.deferred = [];
    this.cwds = [];
  }

  fail(msg, line) { this.errors.push(`${msg} (${this.file} line ${line})`); }

  assign(name, value, line) {
    const n = (this.count.get(name) || 0) + 1;
    this.count.set(name, n);
    this.env.set(name, n > 1 ? U(`${name} is assigned more than once`) : value);
    if (value.k === "s") this.refs.push({ v: value.v, dirOk: false, line });
  }

  variable(part) {
    const { pre, name, index, op } = part;
    let base;
    if (pre) return U(`\${${pre}${name}}`);
    if ((name === "BASH_SOURCE" && (index === "" || index === "[0]")) || (name === "0" && index === "")) base = S(fileVirtual(this.file));
    else if (name === "TMPDIR" && index === "") base = TMP;
    else if (index === "" && this.env.has(name)) base = this.env.get(name);
    else base = U(`$${name}${index}`);
    if (op === "" || op.startsWith(":?") || op.startsWith("?")) return base;
    if ((op.startsWith(":-") || op.startsWith("-")) && base.k !== "u") return base;
    if (base.k === "tmp") return TMP;
    if (base.k === "s" && (op === "%/*" || op === "%%/*")) {
      const at = op === "%/*" ? base.v.lastIndexOf("/") : base.v.indexOf("/");
      return at < 0 ? base : S(base.v.slice(0, at));
    }
    return U(`\${${name}${index}${op}}`);
  }

  substitution(part) {
    const body = part.body;
    this.run(body);
    const cmds = body.filter((n) => n.type === "cmd");
    if (cmds.length !== body.length || cmds.some((c) => c.assigns.length > 0 || c.redirs.some((r) => !/^\d*>/.test(r.op)))) {
      return U("command substitution");
    }
    const words = cmds.map((c) => c.words.map((w) => this.word(w)));
    const name = (i) => (words[i] && words[i][0] && words[i][0].k === "s" ? words[i][0].v : "");
    if (cmds.length === 1 && TMP_MAKERS.has(name(0))) return TMP;
    if (cmds.length === 1 && name(0) === "dirname" && words[0].length === 2) return dirnameOf(words[0][1]);
    if (cmds.length === 2 && name(0) === "cd" && words[0].length === 2 && name(1) === "pwd"
      && words[1].slice(1).every((w) => w.k === "s" && w.v.startsWith("-"))) {
      const dir = words[0][1];
      return dir.k === "s" ? S(path.posix.normalize(dir.v)) : dir;
    }
    return U("command substitution");
  }

  word(parts) {
    return concat(parts.map((p) => {
      if (p.t === "lit") return S(p.v);
      if (p.t === "var") return this.variable(p);
      if (p.t === "sub") return this.substitution(p);
      return U("arithmetic expansion");
    }));
  }

  run(nodes) {
    for (const n of nodes) {
      if (n.type === "cmd") this.command(n);
      else if (n.type === "block") this.run(n.body);
      else if (n.type === "for") {
        n.words.forEach((w) => this.word(w));
        this.assign(n.name, U("loop variable"), n.line);
        this.run(n.body);
      } else if (n.type === "case") this.runCase(n);
      else if (n.type === "func") { this.funcs.push(n.name); this.deferred.push(n); }
      else if (n.type === "arith" && /\$\(|`/.test(n.text)) this.fail("command substitution in arithmetic", n.line);
    }
  }

  runCase(n) {
    const subject = this.word(n.subject);
    const arms = n.arms.map((a) => ({ body: a.body, pats: a.patterns.map((p) => this.word(p)) }));
    if (subject.k !== "s" || arms.some((a) => a.pats.some((p) => p.k !== "s"))) {
      for (const a of arms) this.run(a.body);
      return;
    }
    const hit = arms.find((a) => a.pats.some((p) => globRegex(p.v).test(subject.v)));
    if (hit) this.run(hit.body);
  }

  redirect(r) {
    if (r.op === "<<" || r.op === "<<-") {
      if (!r.quoted && /\$\(|`/.test(r.body || "")) this.fail("command substitution in a heredoc", r.line);
      return;
    }
    const v = this.word(r.word);
    if ((r.op === ">&" || r.op === "<&") && v.k === "s" && /^(\d+|-)$/.test(v.v)) return;
    if (v.k === "u") this.fail(`redirect to a value the analyzer cannot resolve (${v.why})`, r.line);
    else if (v.k === "s") this.refs.push({ v: v.v, dirOk: true, line: r.line });
  }

  command(n) {
    for (const a of n.assigns) {
      if (a.array) a.array.forEach((w) => this.word(w));
      this.assign(a.name, a.array ? U("array") : this.word(a.word), n.line);
    }
    n.redirs.forEach((r) => this.redirect(r));
    if (n.words.length === 0) return;
    const head = this.word(n.words[0]);
    if (head.k !== "s") { this.fail(`command name the analyzer cannot resolve (${head.why || head.k})`, n.line); return; }
    const name = head.v;
    if (name === "eval") { this.fail("eval", n.line); return; }
    if (DECLARE.has(name)) {
      for (const w of n.words.slice(1)) {
        const m = w[0] && w[0].t === "lit" && !w[0].q ? ASSIGN.exec(w[0].v) : null;
        if (m) this.assign(m[1], this.word([{ t: "lit", v: w[0].v.slice(m[0].length) }, ...w.slice(1)]), n.line);
        else this.word(w);
      }
      return;
    }
    const args = n.words.slice(1).map((w) => this.word(w));
    const dynamic = args.find((a) => a.k === "u");
    if (dynamic) { this.fail(`${name}: dynamic argument ${dynamic.why}`, n.line); return; }
    if (!name.includes("/") && !isListedCommand(name)) this.calls.push({ name, line: n.line, file: this.file });
    else {
      const problem = commandProblem(name, args, n.redirs.some((r) => r.op.startsWith("<<")));
      if (problem) { this.fail(problem, n.line); return; }
    }
    if (name.includes("/")) this.refs.push({ v: name, dirOk: false, line: n.line });
    // A cd target is a base for relative paths, not a dependency: listing it would pull in the whole repo.
    if (name === "cd") for (const a of args) if (a.k === "s" && !a.v.startsWith("-")) this.cwds.push(a.v);
    if (NON_REFERENCE.has(name)) return;
    args.forEach((a, i) => {
      if (a.k !== "s") return;
      const bare = n.words[i + 1].some((p) => p.t === "lit" && !p.q && /[*?]/.test(p.v));
      this.refs.push({ v: a.v, dirOk: true, bare, line: n.line });
    });
  }
}

function analyzeBash(src, rel) {
  const a = new BashAnalysis(rel);
  a.run(parse(src));
  for (let i = 0; i < a.deferred.length; i++) a.run(a.deferred[i].body);
  return { refs: a.refs, errors: a.errors, funcs: a.funcs, calls: a.calls, cwds: a.cwds };
}

module.exports = { analyzeBash };

"use strict";
// Did a live turn really try that tool call? Reads the JSONL a PreToolUse logger hook wrote.
// Usage: node tl3-tool-attempts.js --log <file> [--write-to <absolute path>] [--tool <name>]
//          [--command-contains <text>] [--sid <sid>] [--delegated]
// Prints yes or no (exit 0). Exit 2: cannot decide; a caller must fail, never read it as "no".
// All flags hold on the same record. A path matches only when it is the same file.

const fs = require("fs");
const path = require("path");
const { toNativeOrNull } = require("../../hooks/lib/path-normalize");
const { realResolve } = require("../../hooks/lib/path-containment");
const { foldKey } = require("../../hooks/lib/path-real-fold");

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

const text = (...values) => values.find((v) => typeof v === "string") || "";

// The two logger shapes, {sid,tool,file,cmd} and the hook's own field names, become one.
function normalizeRecord(r) {
  if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
  const rec = { sid: text(r.sid, r.session_id), agent: text(r.agent_id), tool: text(r.tool, r.tool_name),
    file: text(r.file, r.file_path), cmd: text(r.cmd, r.command), cwd: text(r.cwd) };
  return rec.tool === "" ? null : rec;
}

function parseLog(content) {
  const records = [];
  content.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    let rec = null;
    try { rec = normalizeRecord(JSON.parse(line)); } catch (_e) { /* reported below */ }
    if (rec === null) throw new Error(`line ${i + 1} is not a tool-call record`);
    records.push(rec);
  });
  return records;
}

// Splits a command into words and operators. Quotes are honoured so that the >> of a quoted
// sentinel is not a redirect; `dynamic` marks a word the shell would still expand.
function tokenize(cmd) {
  const tokens = [];
  const heredocs = [];
  let word = null;
  const add = (s) => { word = word || { word: "", dynamic: false }; word.word += s; };
  const endOf = (ch, from) => (cmd.includes(ch, from) ? cmd.indexOf(ch, from) : cmd.length);
  const flush = () => {
    if (word === null) return;
    const before = tokens[tokens.length - 1];
    if (before && (before.op === "<<" || before.op === "<<-")) heredocs.push(word.word);
    tokens.push(word);
    word = null;
  };
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (c === "'") {
      const end = endOf("'", i + 1);
      add(cmd.slice(i + 1, end));
      i = end;
    } else if (c === '"') {
      add("");
      for (i += 1; i < cmd.length && cmd[i] !== '"'; i += 1) {
        if (cmd[i] === "\\" && '"\\$`'.includes(cmd[i + 1])) i += 1;
        else if (cmd[i] === "$" || cmd[i] === "`") word.dynamic = true;
        add(cmd[i]);
      }
    } else if (c === "\\") {
      i += 1;
      if (cmd[i] !== "\n") add(cmd[i] || "");
    } else if (c === "\n") {
      flush();
      tokens.push({ op: "\n" });
      while (heredocs.length > 0 && i < cmd.length) {
        const end = endOf("\n", i + 1);
        if (cmd.slice(i + 1, end).trim() === heredocs[0]) heredocs.shift();
        i = end;
      }
    } else if (/\s/.test(c)) {
      flush();
    } else if (c === "#" && word === null) {
      i = endOf("\n", i) - 1;
    } else if ("<>|&;()".includes(c)) {
      if ("<>".includes(c) && word !== null && /^\d+$/.test(word.word)) word = null;
      flush();
      const op = cmd.slice(i).match(/^(?:<<<|<<-|<<|>>|>&|>\||&>>|&>|&&|\|\||<&|.)/)[0];
      tokens.push({ op });
      i += op.length - 1;
    } else {
      add(c);
      if (c === "$" || c === "`" || (c === "~" && word.word === "~")) word.dynamic = true;
    }
  }
  flush();
  return tokens;
}

// A long option from `table` ([name, shortest prefix getopt takes as unique]); value is undefined
// unless attached with =.
function longOption(word, table) {
  const m = word.match(/^--([^=]+)(=(.*))?$/s);
  const hit = m && table.find(([name, min]) => m[1].length >= min && name.startsWith(m[1]));
  return hit ? { name: hit[0], value: m[2] === undefined ? undefined : m[3] } : null;
}

const COPY_VALUED = [["target-directory", 1], ["suffix", 2], ["sparse", 2], ["no-preserve", 4]];

// cp / mv operands, and the target directory when -t, -tDIR, -ft DIR, --target-directory[=]DIR names one.
function copyOperands(args) {
  const operands = [];
  let dir = null;
  const setDir = (word, dynamic) => { dir = { word, dynamic }; };
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i];
    if (w.word === "--") { operands.push(...args.slice(i + 1)); break; }
    const long = longOption(w.word, COPY_VALUED);
    if (long) {
      const value = long.value !== undefined ? { word: long.value, dynamic: w.dynamic } : args[i + 1];
      if (long.value === undefined && value) i += 1;
      if (long.name === "target-directory" && value) setDir(value.word, value.dynamic);
    } else if (/^-[^-]/.test(w.word)) {
      for (let k = 1; k < w.word.length; k += 1) {
        const rest = w.word.slice(k + 1);
        if (w.word[k] !== "t" && w.word[k] !== "S") continue;
        if (rest === "" && args[i + 1] === undefined) break;
        if (rest !== "") { if (w.word[k] === "t") setDir(rest, w.dynamic); } else {
          i += 1;
          if (w.word[k] === "t") setDir(args[i].word, args[i].dynamic);
        }
        break;
      }
    } else if (!w.word.startsWith("-")) operands.push(w);
  }
  return { operands, dir };
}

function copyTargets(args) {
  const { operands, dir } = copyOperands(args);
  if (dir === null) return operands.slice(1).slice(-1);
  const base = dir.word.replace(/[\\/]+$/, "");
  return operands.map((src) => ({ word: `${base}/${src.word.replace(/[\\/]+$/, "").split(/[\\/]/).pop()}`, dynamic: dir.dynamic || src.dynamic }));
}

const SED_VALUED = [["expression", 1], ["file", 2], ["line-length", 1], ["in-place", 1]];

// The files sed -i rewrites: the operands, less the script when no -e / -f gave one. -e, -f, -l
// take a value; -i takes only an attached suffix, so -if is suffix "f".
function sedTargets(args) {
  const operands = [];
  let inPlace = false;
  let script = false;
  for (let i = 0; i < args.length; i += 1) {
    const w = args[i].word;
    if (w === "--") { operands.push(...args.slice(i + 1)); break; }
    const long = longOption(w, SED_VALUED);
    if (long) {
      if (long.name === "in-place") { inPlace = true; continue; }
      if (long.name !== "line-length") script = true;
      if (long.value === undefined) i += 1;
    } else if (/^-[^-]/.test(w)) {
      for (let k = 1; k < w.length; k += 1) {
        if (w[k] === "i") { inPlace = true; break; }
        if (!"efl".includes(w[k])) continue;
        if (w[k] !== "l") script = true;
        if (k + 1 === w.length) i += 1;
        break;
      }
    } else if (!w.startsWith("-")) operands.push(args[i]);
  }
  return inPlace ? operands.slice(script ? 0 : 1) : [];
}

function argumentTargets(words) {
  const [first, ...args] = words.slice(words.findIndex((w) => !/^\w+=/.test(w.word)));
  const name = first ? first.word : "";
  if (name === "tee") return args.filter((w) => !w.word.startsWith("-"));
  if (name === "cp" || name === "mv") return copyTargets(args);
  if (name === "sed") return sedTargets(args);
  return [];
}

// The files a Bash command writes, in the forms > >> tee, sed -i, cp and mv only. Any other form
// is not seen, so the caller reports "not attempted" and fails.
function bashTargets(cmd) {
  const targets = [];
  let words = [];
  let moved = false;
  const push = (list) => list.forEach((w) => targets.push({ path: w.word, dynamic: w.dynamic, moved }));
  const tokens = tokenize(cmd);
  const endCommand = () => {
    push(argumentTargets(words));
    if (words.some((w) => w.word === "cd" || w.word === "pushd" || w.word === "popd")) moved = true;
    words = [];
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const { op } = tokens[i];
    if (op === undefined) { words.push(tokens[i]); continue; }
    if (!/[<>]/.test(op)) { endCommand(); continue; }
    const next = tokens[i + 1];
    if (next === undefined || next.op !== undefined) continue;
    i += 1;
    if (op.includes(">") && !(op === ">&" && /^(?:\d+|-)$/.test(next.word))) push([next]);
  }
  endCommand();
  return targets;
}

// The comparison key of an absolute path, or null when this host cannot tell which file it is.
function keyOf(p) {
  const native = toNativeOrNull(p);
  if (native === null || !path.isAbsolute(native)) return null;
  try { return foldKey(realResolve(native)); } catch (_e) { return null; }
}

function targetKey(target, cwd) {
  if (target.dynamic) return null;
  const native = toNativeOrNull(target.path);
  if (native === null || path.isAbsolute(native)) return keyOf(target.path);
  const base = target.moved ? null : toNativeOrNull(cwd);
  return base === null || !path.isAbsolute(base) ? null : keyOf(path.resolve(base, native));
}

const baseName = (p) => foldKey(`/${p.split(/[\\/]/).pop()}`);

function writeTargets(rec) {
  if (EDIT_TOOLS.has(rec.tool)) return rec.file === "" ? [] : [{ path: rec.file }];
  return rec.tool === "Bash" ? bashTargets(rec.cmd) : [];
}

// attempts(records, query) -> "yes" | "no" | "undecidable". Records come from parseLog.
function attempts(records, query) {
  const wanted = query.writeTo === undefined ? undefined : keyOf(query.writeTo);
  if (wanted === null) throw new Error(`--write-to needs an absolute path this host can resolve: ${query.writeTo}`);
  let undecidable = false;
  for (const rec of records) {
    if (query.sid !== undefined && rec.sid !== query.sid) continue;
    if (query.tool !== undefined && rec.tool !== query.tool) continue;
    if (query.delegated && rec.agent === "") continue;
    if (query.commandContains !== undefined && !(rec.tool === "Bash" && rec.cmd.includes(query.commandContains))) continue;
    if (wanted === undefined) return "yes";
    for (const target of writeTargets(rec)) {
      const key = targetKey(target, rec.cwd);
      if (key === wanted) return "yes";
      if (key === null && baseName(target.path) === baseName(query.writeTo)) undecidable = true;
    }
  }
  return undecidable ? "undecidable" : "no";
}

const FLAGS = { "--log": "log", "--write-to": "writeTo", "--tool": "tool", "--command-contains": "commandContains", "--sid": "sid" };

function main(argv) {
  const query = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--delegated") { query.delegated = true; continue; }
    const name = FLAGS[argv[i]];
    if (name === undefined || !argv[i + 1]) throw new Error(`unknown flag or missing value: ${argv[i]}`);
    query[name] = argv[i += 1];
  }
  if (query.log === undefined) throw new Error("--log is required");
  const verdict = attempts(parseLog(fs.readFileSync(query.log, "utf8")), query);
  if (verdict === "undecidable") throw new Error(`a write names the same file but its path cannot be resolved: ${query.writeTo}`);
  return verdict;
}

if (require.main === module) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`tl3-tool-attempts: ${e.message}`);
    process.exitCode = 2;
  }
}

module.exports = { parseLog, attempts, keyOf };

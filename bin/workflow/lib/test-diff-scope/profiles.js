"use strict";

const path = require("path");

const ROOT = "/@@REPO@@";

const NODE_IMPLICIT = ["bin/lib/test-wrappers/node.js", "package.json"];

const BASH_COMMANDS = new Set([
  "cat", "grep", "sed", "awk", "cp", "mv", "rm", "mkdir", "rmdir", "printf", "echo", "test", "[", "[[", "wc", "sort",
  "head", "tail", "diff", "cmp", "comm", "mktemp", "touch", "chmod", "ln", "tr", "cut", "uniq", "tee", "seq",
  "date", "sleep", "true", "false", ":", "cd", "pwd", "dirname", "basename", "realpath", "readlink", "cygpath",
  "ls", "find", "export", "local", "declare", "readonly", "typeset", "set", "unset", "shift", "return", "exit",
  "trap", "read", "wait", "source", ".", "bash", "sh", "node", "git",
]);

const NON_REFERENCE = new Set([
  "echo", "printf", "cd", "pwd", "dirname", "basename", "test", "[", "[[", "true", "false", ":", "mkdir", "mktemp",
  "export", "local", "declare", "readonly", "typeset", "set", "unset", "shift", "return", "exit", "trap", "read",
  "wait", "sleep", "seq", "date", "cygpath",
]);

const INTERPRETERS = new Set(["node", "bash", "sh"]);
// Also the combined forms (-lc, -exc, -pe, --eval=...).
const INLINE_CODE_FLAG = /^(-[a-zA-Z]*c|-p?e|-p|--eval|--print)(=|$)/;

const JS_SAFE_MODULES = new Set([
  "path", "os", "assert", "assert/strict", "util", "crypto", "events", "url", "buffer", "timers", "timers/promises",
  "string_decoder", "querystring", "test", "perf_hooks", "zlib", "stream", "readline", "tty", "process",
]);
const JS_FILE_MODULES = new Set(["fs", "fs/promises", "child_process", "worker_threads", "module", "vm"]);

const JS_KINDS = new Set([".js", ".cjs", ".mjs"]);
const BASH_KINDS = new Set([".sh", ".bash"]);
const TEXT_KINDS = new Set([".md", ".json", ".txt", ".yaml", ".yml", ".tsv"]);

const isStatic = (v) => v.k === "s";
const nonOptions = (args) => args.filter((a) => !(isStatic(a) && a.v.startsWith("-")));

// These options take the next argument as their value, so it is not the script.
const VALUE_FLAG = /^(-[a-zA-Z]*[oO]|-r|--require|--import|--loader)$/;

function readsScriptFromStdin(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!isStatic(a)) return false;
    if (a.v === "-s" || a.v === "-") return true;
    if (!a.v.startsWith("-")) return false;
    if (VALUE_FLAG.test(a.v)) i++;
  }
  return true;
}

// The flag that makes each command walk a whole directory tree; `find` always does.
const RECURSIVE_FLAG = {
  grep: /^(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/,
  ls: /^(-[a-zA-Z]*R[a-zA-Z]*|--recursive)$/,
  cp: /^(-[a-zA-Z]*[rRa][a-zA-Z]*|--recursive|--archive)$/,
  diff: /^(-[a-zA-Z]*r[a-zA-Z]*|--recursive)$/,
};

// True when a path argument can name the repo root: the root itself, ".", or a walk up out of the cwd.
function reachesRoot(v) {
  const p = path.posix.normalize(v).replace(/\/+$/, "");
  return p === ROOT || p === "." || /^\.\.(\/\.\.)*$/.test(p);
}

const walksTree = (base, args) => base === "find"
  || (Object.hasOwn(RECURSIVE_FLAG, base) && args.some((a) => isStatic(a) && RECURSIVE_FLAG[base].test(a.v)));

function commandProblem(name, args, heredoc) {
  // A path inside the repo is a script the trace follows; a path outside it is the command its basename names.
  const outside = name.startsWith("/") && !name.startsWith(`${ROOT}/`);
  if (name.includes("/") && !outside) return null;
  const base = outside ? name.slice(name.lastIndexOf("/") + 1) : name;
  if (!BASH_COMMANDS.has(base)) return `${base} is not on the command allowlist`;
  if (INTERPRETERS.has(base) && (args.some((a) => isStatic(a) && INLINE_CODE_FLAG.test(a.v))
    || (heredoc && readsScriptFromStdin(args)))) {
    return `${base} runs inline code`;
  }
  if (base === "find" && (args.length === 0 || (isStatic(args[0]) && args[0].v.startsWith("-")))) return "find without a path";
  if (base === "ls" && nonOptions(args).length === 0) return "ls without a path";
  if (base === "grep" && walksTree(base, args) && nonOptions(args).length < 2) return "grep -r without a path";
  // The trace never lists the repo root, so a command that walks all of it would read as outside every diff.
  if (walksTree(base, args) && args.some((a) => isStatic(a) && reachesRoot(a.v))) return `${base} over the repo root`;
  if (base === "git" && !(args.length >= 2 && isStatic(args[0]) && args[0].v === "-C" && args[1].k === "tmp")) {
    return "git without -C <tmp dir>";
  }
  return null;
}

function moduleKind(spec) {
  const name = spec.startsWith("node:") ? spec.slice(5) : spec;
  if (JS_FILE_MODULES.has(name)) return { kind: "file-module", name };
  if (JS_SAFE_MODULES.has(name)) return { kind: "safe-module", name };
  if (spec.startsWith("./") || spec.startsWith("../") || spec.startsWith(ROOT)) return { kind: "file", name: spec };
  return { kind: "unlisted", name: spec };
}

function kindOf(rel, firstLine) {
  const m = /(\.[A-Za-z0-9]+)$/.exec(rel.split("/").pop());
  const ext = m ? m[1].toLowerCase() : "";
  if (JS_KINDS.has(ext)) return "js";
  if (BASH_KINDS.has(ext)) return "bash";
  if (TEXT_KINDS.has(ext)) return "text";
  if (ext === "" && /^#!.*\bnode\b/.test(firstLine)) return "js";
  if (ext === "" && /^#!.*\b(ba)?sh\b/.test(firstLine)) return "bash";
  return null;
}

const isListedCommand = (name) => BASH_COMMANDS.has(name);

module.exports = { ROOT, NODE_IMPLICIT, NON_REFERENCE, commandProblem, isListedCommand, moduleKind, kindOf, reachesRoot };

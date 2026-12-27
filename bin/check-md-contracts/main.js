"use strict";

// CLI for bin/check-md-contracts.sh (#1452): the machine-checkable contracts between prompt and
// doc files and the code that owns their values. Exit 0 = clean, 1 = violation, 2 = usage error
// or unreadable input (never "clean").
//   (no args)      every check over the tracked files of this checkout
//   --staged       the index of the cwd repository (unchanged paths read from disk)
//   --root <dir>   the tracked files of <dir>, or every file when <dir> is no git tree
//   --only <check> one check by id

const fs = require("fs");
const path = require("path");
const { InputError, diskTree, stagedTree } = require("./tree");

// The module set may be copied into a throwaway repo, so the checkout is located from here.
const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..");
const CHECKS = Object.assign(
  {},
  require("./markers").checks,
  require("./values").checks,
  require("./literals").checks,
  require("./frontmatter").checks,
  require("./workers").checks,
  require("./vocab").checks,
  require("./procedures").checks,
  require("./refs").checks,
);

class UsageError extends Error {}

// Git Bash may hand over MSYS drive-letter paths; Node's fs needs the C:/ spelling on Windows.
function nativePath(p) {
  const m = process.platform === "win32" && /^\/([A-Za-z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] || "/"}` : p;
}

function parseArgs(argv) {
  const opts = { staged: false, root: null, only: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged") opts.staged = true;
    else if (a === "--root" || a === "--only") {
      if (i + 1 >= argv.length || argv[i + 1] === "") throw new UsageError(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else throw new UsageError(`unknown argument: ${a}`);
  }
  if (opts.staged && opts.root !== null) throw new UsageError("--staged and --root exclude each other");
  if (opts.only !== null && !Object.hasOwn(CHECKS, opts.only)) throw new UsageError(`--only names no known check (${Object.keys(CHECKS).join(", ")})`);
  if (opts.root !== null && !fs.statSync(nativePath(opts.root), { throwIfNoEntry: false })?.isDirectory()) throw new UsageError("--root is not a directory");
  return opts;
}

// ownJson(tree, staged) → the gate's own data file: from the judged index, else from this checkout.
function ownJson(tree, staged) {
  return (rel) => {
    if (staged) return tree.json(rel);
    try {
      return JSON.parse(fs.readFileSync(path.join(SCRIPT_CHECKOUT_ROOT, rel), "utf8"));
    } catch (e) {
      throw new InputError(`cannot read ${rel}: ${e.message}`);
    }
  };
}

function collect(opts, cwd, readStaged, env) {
  let tree;
  if (opts.staged) tree = stagedTree(cwd, readStaged, env);
  else tree = diskTree(opts.root === null ? SCRIPT_CHECKOUT_ROOT : path.resolve(nativePath(opts.root)));
  if (tree.files.length === 0) throw new UsageError("no file to check");
  const own = ownJson(tree, opts.staged);
  const names = opts.only === null ? Object.keys(CHECKS) : [opts.only];
  return names.flatMap((id) => CHECKS[id](tree, own).map((v) => ({ id, ...v })));
}

// run({ argv, cwd, env, readStaged, stagedPaths, stdout, stderr }) -> rc. readStaged(rel) gives a
// staged blob (the pre-commit snapshot); stagedPaths, when given, keeps only the violations of
// those files (merge narrowing).
function run({ argv = [], cwd = process.cwd(), env = process.env, readStaged = null, stagedPaths = null, stdout = process.stdout, stderr = process.stderr } = {}) {
  let found;
  try {
    found = collect(parseArgs(argv), nativePath(cwd), readStaged, env);
  } catch (e) {
    // Anything that stops a check from finishing is an error, never a clean verdict.
    stderr.write(`check-md-contracts: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  if (stagedPaths !== null) {
    const keep = new Set(stagedPaths);
    found = found.filter((v) => keep.has(v.file));
  }
  const lines = [...new Set(found.map((v) => `${v.id}: ${v.file}: ${v.message}`))].sort();
  if (lines.length === 0) return 0;
  stdout.write(lines.join("\n") + "\n");
  stderr.write(`check-md-contracts: ${lines.length} violation(s). See docs/architecture/claude-code/md-contracts-check.md.\n`);
  return 1;
}

module.exports = { run, CHECKS };

if (require.main === module) process.exitCode = run({ argv: process.argv.slice(2) });

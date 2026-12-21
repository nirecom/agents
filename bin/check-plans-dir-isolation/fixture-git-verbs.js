"use strict";

// Read/write table for fixture git calls (#2450): only a form proven to be a read is a read;
// everything else — an unknown or variable subcommand included — counts as a write.

const ALWAYS_READ = new Set([
  "status", "log", "show", "diff", "rev-parse", "rev-list", "ls-files", "ls-tree", "ls-remote",
  "cat-file", "describe", "grep", "blame", "shortlog", "for-each-ref", "show-ref", "merge-base",
  "name-rev", "check-ignore", "check-attr", "check-ref-format", "var", "version", "help",
  "count-objects", "fsck", "cherry", "whatchanged", "verify-commit", "verify-tag", "diff-tree",
  "diff-files", "diff-index", "range-diff", "archive",
]);

const VALUE_SHORT = { tag: new Set(["m", "F", "u"]), branch: new Set(["u"]) };

// parse(args, valueShort) → { opts: Set of "-x" / "--long", pos: positional words }.
function parse(args, valueShort = new Set()) {
  const opts = new Set();
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      pos.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      opts.add(a.split("=")[0]);
    } else if (a.length > 1 && a.startsWith("-")) {
      for (let k = 1; k < a.length; k++) {
        opts.add(`-${a[k]}`);
        if (valueShort.has(a[k])) {
          if (k === a.length - 1) i++;
          break;
        }
      }
    } else {
      pos.push(a);
    }
  }
  return { opts, pos };
}

const any = (opts, list) => list.some((o) => opts.has(o));

const CONFIG_READ_OPTS = ["--get", "--get-all", "--get-regexp", "--get-urlmatch", "-l", "--list"];
const CONFIG_WRITE_OPTS = ["--unset", "--unset-all", "--add", "--replace-all", "--rename-section", "--remove-section", "-e", "--edit"];
const CONFIG_WRITE_VERBS = new Set(["set", "unset", "rename-section", "remove-section", "edit"]);
const BRANCH_WRITE_OPTS = ["-d", "-D", "-m", "-M", "-c", "-C", "-f", "-u", "--delete", "--move", "--copy", "--force",
  "--set-upstream-to", "--unset-upstream", "--edit-description", "--track", "--no-track"];
const TAG_WRITE_OPTS = ["-d", "-a", "-s", "-u", "-f", "-m", "-F", "--delete", "--annotate", "--sign", "--local-user",
  "--force", "--message", "--file"];

const verbIn = (pos, verbs) => pos.length > 0 && verbs.includes(pos[0]);
const verbNoneOr = (pos, verbs) => pos.length === 0 || verbs.includes(pos[0]);

const CONDITIONAL = {
  config: ({ opts, pos }) => {
    if (any(opts, CONFIG_READ_OPTS) || verbIn(pos, ["get", "list"])) return true;
    if (any(opts, CONFIG_WRITE_OPTS) || (pos.length > 0 && CONFIG_WRITE_VERBS.has(pos[0]))) return false;
    return pos.length === 1;
  },
  branch: ({ opts, pos }) =>
    opts.has("--show-current") || (!any(opts, BRANCH_WRITE_OPTS) && (pos.length === 0 || any(opts, ["-l", "--list"]))),
  tag: ({ opts, pos }) =>
    !any(opts, TAG_WRITE_OPTS) && (pos.length === 0 || any(opts, ["-l", "--list", "-v", "--verify"])),
  remote: ({ pos }) => verbNoneOr(pos, ["show", "get-url"]),
  stash: ({ pos }) => verbIn(pos, ["list", "show"]),
  worktree: ({ pos }) => verbIn(pos, ["list"]),
  "symbolic-ref": ({ opts, pos }) => !any(opts, ["-d", "--delete"]) && pos.length === 1,
  notes: ({ pos }) => verbIn(pos, ["list", "show"]),
  reflog: ({ pos }) => verbNoneOr(pos, ["show", "exists"]),
  submodule: ({ pos }) => verbIn(pos, ["status", "summary"]),
  "sparse-checkout": ({ pos }) => verbIn(pos, ["list"]),
  apply: ({ opts }) => any(opts, ["--check", "--stat", "--numstat", "--summary"]) && !any(opts, ["--apply", "--index", "--cached"]),
  "hash-object": ({ opts }) => !opts.has("-w"),
};

// isWrite(subcommand, args) — subcommand null means it could not be read off the call.
function isWrite(subcommand, args) {
  if (typeof subcommand !== "string" || subcommand === "") return true;
  if (ALWAYS_READ.has(subcommand)) return false;
  const rule = CONDITIONAL[subcommand];
  if (!rule) return true;
  return !rule(parse(args, VALUE_SHORT[subcommand]));
}

module.exports = { isWrite };

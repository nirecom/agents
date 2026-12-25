"use strict";
// bin/lib/mcp-fs-server/codegraph.js — codegraph_explore over this repository's own index (#2929 Step 20-3, 20-5).
// codegraph is an aid: a review stands on read_file and search_text alone. So every way it can fail is a normal
// answer that says to go on without it, and never carries codegraph's stderr or a refused path.

const { classifyIndex } = require("../../codegraph-lifecycle/index-health");
const { spawnCodegraph } = require("../../../hooks/lib/codegraph-boundary");
const { resolveRoot, judgePath } = require("./access");
const { checkCodegraphOutput } = require("./codegraph-output");

const RUN_LIMIT_MS = 30000;
const MAX_STDOUT_BYTES = 256 * 1024;
const MAX_QUERY_CHARS = 1000;
const MAX_FILES = 20;
const INDEX_FILE = ".codegraph/codegraph.db";

const SPAWN_REASONS = {
  ENOENT: "the command was not found",
  ETIMEDOUT: "it did not finish in time",
  ENOBUFS: "the result is too large",
};

const unusable = (reason) => ({ text: `codegraph cannot be used: ${reason}. Continue with read_file and search_text.` });

// badArgument(args) — the complaint about the arguments, or null.
function badArgument(args) {
  const extra = Object.keys(args).find((name) => name !== "query" && name !== "max_files");
  if (extra !== undefined) return "only query and max_files are accepted";
  const { query, max_files: maxFiles } = args;
  if (typeof query !== "string" || query.trim() === "") return "query argument required";
  if (query.includes("\0")) return "query must not hold a NUL character";
  if (query.length > MAX_QUERY_CHARS) return `query is longer than ${MAX_QUERY_CHARS} characters`;
  if (maxFiles !== undefined && !(Number.isInteger(maxFiles) && maxFiles >= 1 && maxFiles <= MAX_FILES)) return `max_files must be an integer from 1 to ${MAX_FILES}`;
  return null;
}

// codegraphExplore(rootDir, args, { timeoutMs }) — { text }, or { error: { code, message } } for bad arguments.
function codegraphExplore(rootDir, args, { timeoutMs = RUN_LIMIT_MS } = {}) {
  const complaint = badArgument(args || {});
  if (complaint) return { error: { code: -32000, message: complaint } };

  const root = resolveRoot(rootDir);
  // The place comes first: an index reached through a link to another worktree is not opened at all.
  if (judgePath(root, INDEX_FILE).status !== "ok" || classifyIndex(root.real) !== "valid") return unusable("there is no usable index");

  const limit = args.max_files === undefined ? [] : ["--max-files", String(args.max_files)];
  const run = spawnCodegraph(["explore", "--path", root.real, ...limit, "--", args.query.replace(/\r\n|\r|\n/g, " ")], {
    cwd: root.real, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs, maxBuffer: MAX_STDOUT_BYTES,
  });
  if (run.error) return unusable(SPAWN_REASONS[run.error.code] || "it could not be started");
  if (run.status !== 0) return unusable("it ended abnormally");

  const checked = checkCodegraphOutput(root.real, run.stdout);
  return checked.ok ? { text: checked.text } : unusable(checked.reason);
}

module.exports = { codegraphExplore };

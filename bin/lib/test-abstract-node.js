"use strict";
// bin/lib/test-abstract-node.js — the test abstract node (#2488): the one door every test run goes through.
// resolveNode(projectRoot) picks the test compute node named by TEST_COMPUTE_NODE (.env first, then
// process.env; blank or unset means local). An unknown name throws; it never falls back to local.
// runSuite(request, launch) — a whole or file-selected run; returns launch's value untouched.
// runFile(request) — one test file ({wt, rel, timeout, logdir, seq, cwd, env?, baseEnv?}); returns the exit code.
// baseEnv replaces process.env as the child's base env.
// Both tag the child env with RUN_ALL_TEST_COMPUTE_NODE=<node name>.
// CLI: node test-abstract-node.js run-file --wt <dir> --rel <path> --timeout <s> --logdir <dir> --seq <n>.
const fs = require("node:fs");
const path = require("node:path");

const NODE_KEY = "TEST_COMPUTE_NODE";
const DEFAULT_NODE = "local";
const NODES = {
  local: () => require("./test-compute-node/local"),
};

class UnknownTestComputeNodeError extends Error {
  constructor(name) {
    super(`unknown test compute node '${name}' (${NODE_KEY}); known: ${Object.keys(NODES).join(", ")}`);
    this.code = "UNKNOWN_TEST_COMPUTE_NODE";
  }
}

const nonBlank = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

// Exception: a copy of bin/lib without hooks/lib (run-tests baseline fixtures) has no .env reader,
// so it reads as "no .env value". A present reader that fails to load is thrown.
function dotenvValue(projectRoot) {
  const loadEnvPath = path.join(__dirname, "..", "..", "hooks", "lib", "load-env.js");
  if (!fs.existsSync(loadEnvPath)) return null;
  const env = require(loadEnvPath).readEffectiveEnvFile(projectRoot);
  return nonBlank(env && env[NODE_KEY]);
}

function resolveNodeName(projectRoot) {
  const name = dotenvValue(projectRoot) || nonBlank(process.env[NODE_KEY]) || DEFAULT_NODE;
  if (!Object.prototype.hasOwnProperty.call(NODES, name)) throw new UnknownTestComputeNodeError(name);
  return name;
}

function resolveNode(projectRoot) {
  return NODES[resolveNodeName(projectRoot)]();
}

function tagged(request, name) {
  const env = Object.assign({}, request.env, { RUN_ALL_TEST_COMPUTE_NODE: name });
  return Object.assign({}, request, { env });
}

function runSuite(request, launch) {
  const name = resolveNodeName(request.cwd);
  return NODES[name]().runSuite(tagged(request, name), launch);
}

function runFile(request) {
  const name = resolveNodeName(request.cwd || process.cwd());
  return NODES[name]().runFile(tagged(request, name));
}

const RUN_FILE_FLAGS = ["wt", "rel", "timeout", "logdir", "seq"];

// parseRunFileArgs(argv) — the run-file flags, or null when one is missing, repeated or unknown.
function parseRunFileArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const m = /^--([a-z]+)$/.exec(argv[i]);
    if (m === null || !RUN_FILE_FLAGS.includes(m[1]) || m[1] in out || i + 1 >= argv.length) return null;
    out[m[1]] = argv[i + 1];
  }
  return RUN_FILE_FLAGS.every((k) => k in out) ? out : null;
}

function main(argv) {
  const usage = "usage: test-abstract-node run-file --wt <dir> --rel <path> --timeout <s> --logdir <dir> --seq <n>\n";
  if (argv[0] !== "run-file") {
    process.stderr.write(usage);
    return 2;
  }
  const req = parseRunFileArgs(argv.slice(1));
  if (req === null) {
    process.stderr.write(usage);
    return 2;
  }
  try {
    return runFile(Object.assign(req, { cwd: process.cwd() }));
  } catch (e) {
    process.stderr.write(`test-abstract-node: ${e && e.message ? e.message : e}\n`);
    return 2;
  }
}

module.exports = { resolveNode, runSuite, runFile, main, UnknownTestComputeNodeError };

if (require.main === module) process.exitCode = main(process.argv.slice(2));

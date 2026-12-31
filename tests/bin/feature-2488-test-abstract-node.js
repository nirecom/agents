#!/usr/bin/env node
"use strict";
// Tests: bin/lib/test-abstract-node.js, bin/lib/test-compute-node/local.js, bin/test-abstract-node
// Tags: TL2, bin, run-tests, test-abstract-node, test-compute-node, scope:issue-specific, pwsh-not-required
// #2488 commit 1: resolveNode(projectRoot) picks the test compute node from TEST_COMPUTE_NODE (.env first,
// then process.env, default local; an unknown name throws), and runSuite(request, launch) hands launch a
// request carrying env.RUN_ALL_TEST_COMPUTE_NODE and returns launch's value untouched. Each probe runs in a
// child node with a pinned env and a fixture AGENTS_MAIN_ROOT, so neither the developer's .env nor a module
// cache decides the verdict. Assumption (plan silent): an empty or blank value reads as unset (local).
// TL3 gap: the worker's real spawn.run as launch (test-runner.js) is covered by tests/hooks/feature-2863-test-runner*.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "tan-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const ROOT = path.resolve(__dirname, "..", "..");
const ABSTRACT = path.join(ROOT, "bin", "lib", "test-abstract-node.js");
const LOCAL = path.join(ROOT, "bin", "lib", "test-compute-node", "local.js");

// The child: one operation on the modules under test, reported as one JSON object.
const DRIVER = [
  "const [abs, loc, op, root, reqJson] = process.argv.slice(1);",
  "const out = {};",
  "try {",
  "  const A = require(abs);",
  "  if (op === 'resolve') {",
  "    out.isLocal = A.resolveNode(root) === require(loc);",
  "  } else {",
  "    const req = JSON.parse(reqJson);",
  "    const envBefore = JSON.stringify(req.env);",
  "    const sentinel = { status: 0, stdout: 'Results: 1 passed\\nRUN_CONTRACT: x\\n', stderr: '' };",
  "    const calls = [];",
  "    const launch = (...a) => { calls.push(JSON.parse(JSON.stringify(a))); return sentinel; };",
  "    const M = op === 'suite' ? A : require(loc);",
  "    const ret = M.runSuite(req, launch);",
  "    out.same = ret === sentinel;",
  "    out.stdout = ret && ret.stdout;",
  "    out.calls = calls;",
  "    out.reqEnvUnchanged = JSON.stringify(req.env) === envBefore;",
  "    out.procEnvNode = process.env.RUN_ALL_TEST_COMPUTE_NODE === undefined ? null : process.env.RUN_ALL_TEST_COMPUTE_NODE;",
  "  }",
  "} catch (e) { out.error = String((e && e.message) || e); out.code = (e && e.code) || null; }",
  "process.stdout.write(JSON.stringify(out));",
].join("\n");

let seq = 0;
// fixtureRoot(dotenv) — a project root whose .env holds <dotenv> (no .env when null).
function fixtureRoot(dotenv) {
  seq += 1;
  const dir = path.join(TMP, `root-${seq}`);
  fs.mkdirSync(dir, { recursive: true });
  if (dotenv !== null) fs.writeFileSync(path.join(dir, ".env"), dotenv);
  return dir;
}

// probe(op, root, procValue, request) — runs the driver with TEST_COMPUTE_NODE=<procValue> (unset when
// undefined) and AGENTS_MAIN_ROOT=<root>; returns the parsed JSON.
function probe(op, root, procValue, request) {
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: root });
  for (const k of ["TEST_COMPUTE_NODE", "RUN_ALL_TEST_COMPUTE_NODE", "CLAUDE_PROJECT_DIR"]) delete env[k];
  if (procValue !== undefined) env.TEST_COMPUTE_NODE = procValue;
  const done = spawnSync(process.execPath, ["-e", DRIVER, ABSTRACT, LOCAL, op, root, JSON.stringify(request || {})],
    { cwd: root, env, encoding: "utf8", timeout: 60000 });
  assert.equal(done.error, undefined, `driver did not run: ${done.error}`);
  try {
    return JSON.parse(done.stdout);
  } catch {
    throw new Error(`driver output is not JSON: ${done.stdout} ${done.stderr}`);
  }
}

// launchRequest(calls) — the single object launch received.
function launchRequest(calls) {
  assert.equal(calls.length, 1, `launch must be called exactly once, got ${calls.length}`);
  const obj = calls[0].find((a) => a !== null && typeof a === "object" && !Array.isArray(a));
  assert.ok(obj, `launch got no request object: ${JSON.stringify(calls[0])}`);
  return obj;
}

const REQUEST = { cwd: "", args: ["--all", "tests/bin/x.sh"], env: { TAN_CALLER: "kept" }, timeoutMs: 123000 };

caseBegin("resolve-defaults-to-local-when-unset-everywhere", "bin/lib/test-abstract-node.js");
test("resolveNode: no .env value and no process value gives the local node module", () => {
  const out = probe("resolve", fixtureRoot(null), undefined);
  assert.deepEqual(out, { isLocal: true });
});
caseEnd();

caseBegin("resolve-dotenv-value-wins-over-process-env", "bin/lib/test-abstract-node.js");
test("resolveNode: .env says nope, process says local -> throws (the .env value is the one read)", () => {
  const out = probe("resolve", fixtureRoot("TEST_COMPUTE_NODE=nope\n"), "local");
  assert.ok(out.error, `expected a throw, got ${JSON.stringify(out)}`);
  assert.notEqual(out.code, "MODULE_NOT_FOUND", out.error);
  assert.match(out.error, /nope/);
});
test("resolveNode: .env says local, process says nope -> local", () => {
  const out = probe("resolve", fixtureRoot("TEST_COMPUTE_NODE=local\n"), "nope");
  assert.deepEqual(out, { isLocal: true });
});
caseEnd();

caseBegin("resolve-process-env-used-without-dotenv-value", "bin/lib/test-abstract-node.js");
test("resolveNode: no .env, process says local -> local", () => {
  const out = probe("resolve", fixtureRoot(null), "local");
  assert.deepEqual(out, { isLocal: true });
});
caseEnd();

caseBegin("resolve-unknown-node-throws-without-fallback", "bin/lib/test-abstract-node.js");
test("resolveNode: an unknown name throws naming it, never falls back to local", () => {
  const out = probe("resolve", fixtureRoot(null), "nope");
  assert.ok(out.error, `expected a throw, got ${JSON.stringify(out)}`);
  assert.notEqual(out.code, "MODULE_NOT_FOUND", out.error);
  assert.match(out.error, /nope/);
  assert.equal(out.isLocal, undefined);
});
caseEnd();

caseBegin("resolve-blank-value-reads-as-unset", "bin/lib/test-abstract-node.js");
test("resolveNode: a blank process value and an empty .env value both give local", () => {
  assert.deepEqual(probe("resolve", fixtureRoot(null), "   "), { isLocal: true });
  assert.deepEqual(probe("resolve", fixtureRoot("TEST_COMPUTE_NODE=\n"), undefined), { isLocal: true });
});
caseEnd();

caseBegin("run-suite-returns-launch-value-untouched", "bin/lib/test-abstract-node.js");
test("runSuite: returns launch's object itself (===) with its strings unchanged", () => {
  const root = fixtureRoot(null);
  const out = probe("suite", root, undefined, Object.assign({}, REQUEST, { cwd: root }));
  assert.equal(out.error, undefined, out.error);
  assert.equal(out.same, true);
  assert.equal(out.stdout, "Results: 1 passed\nRUN_CONTRACT: x\n");
});
caseEnd();

caseBegin("run-suite-tags-node-and-passes-request-through", "bin/lib/test-abstract-node.js");
test("runSuite: launch gets env.RUN_ALL_TEST_COMPUTE_NODE=local plus the caller's cwd, args, env, timeoutMs", () => {
  const root = fixtureRoot(null);
  const out = probe("suite", root, undefined, Object.assign({}, REQUEST, { cwd: root }));
  assert.equal(out.error, undefined, out.error);
  const req = launchRequest(out.calls);
  assert.equal(req.env && req.env.RUN_ALL_TEST_COMPUTE_NODE, "local");
  assert.equal(req.env.TAN_CALLER, "kept");
  assert.equal(req.cwd, root);
  assert.equal(req.timeoutMs, 123000);
  assert.deepEqual(req.args.slice(-REQUEST.args.length), REQUEST.args);
});
test("runSuite: the caller's request.env and process.env are not mutated", () => {
  const root = fixtureRoot(null);
  const out = probe("suite", root, undefined, Object.assign({}, REQUEST, { cwd: root }));
  assert.equal(out.error, undefined, out.error);
  assert.equal(out.reqEnvUnchanged, true);
  assert.equal(out.procEnvNode, null);
});
caseEnd();

caseBegin("run-suite-unknown-node-never-launches", "bin/lib/test-abstract-node.js");
test("runSuite: with TEST_COMPUTE_NODE=nope it throws and launch is never called", () => {
  const root = fixtureRoot(null);
  const out = probe("suite", root, "nope", Object.assign({}, REQUEST, { cwd: root }));
  assert.ok(out.error, `expected a throw, got ${JSON.stringify(out)}`);
  assert.notEqual(out.code, "MODULE_NOT_FOUND", out.error);
  assert.equal(out.calls, undefined);
});
caseEnd();

caseBegin("local-run-suite-launches-run-all-unchanged", "bin/lib/test-compute-node/local.js");
test("local.runSuite: launches tests/run-all.sh once and returns launch's object itself", () => {
  const root = fixtureRoot(null);
  const out = probe("local-suite", root, undefined, Object.assign({}, REQUEST, { cwd: root }));
  assert.equal(out.error, undefined, out.error);
  const req = launchRequest(out.calls);
  assert.match(JSON.stringify(req), /tests\/run-all\.sh/);
  assert.deepEqual(req.args.slice(-REQUEST.args.length), REQUEST.args);
  assert.equal(out.same, true);
  assert.equal(out.stdout, "Results: 1 passed\nRUN_CONTRACT: x\n");
});
caseEnd();

const CLI = path.join(ROOT, "bin", "test-abstract-node");
// cliRun(args, procValue) — bin/test-abstract-node in a fixture root with a pinned env.
function cliRun(args, procValue) {
  const root = fixtureRoot(null);
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: root });
  for (const k of ["TEST_COMPUTE_NODE", "RUN_ALL_TEST_COMPUTE_NODE", "CLAUDE_PROJECT_DIR"]) delete env[k];
  if (procValue !== undefined) env.TEST_COMPUTE_NODE = procValue;
  const r = spawnSync(process.execPath, [CLI].concat(args), { cwd: root, env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.error, undefined, `CLI did not run: ${r.error}`);
  return r;
}
const RUN_FILE_OK = ["--wt", ".", "--rel", "tests/x.sh", "--timeout", "5", "--logdir", ".", "--seq", "1"];

caseBegin("cli-usage-errors-exit-two", "bin/test-abstract-node");
test("bin/test-abstract-node: no args, an unknown subcommand, or bad run-file flags exit 2 with the usage", () => {
  const cases = [
    ["no arguments", []],
    ["unknown subcommand", ["run-suite"]],
    ["run-file without flags", ["run-file"]],
    ["a run-file flag missing", ["run-file"].concat(RUN_FILE_OK.slice(0, -2))],
    ["a flag without its value", ["run-file"].concat(RUN_FILE_OK, ["--seq"])],
    ["an unknown flag", ["run-file"].concat(RUN_FILE_OK, ["--bogus", "1"])],
    ["a repeated flag", ["run-file"].concat(RUN_FILE_OK, ["--rel", "tests/y.sh"])],
  ];
  for (const [label, args] of cases) {
    const r = cliRun(args);
    assert.equal(r.status, 2, `${label}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^usage: test-abstract-node run-file /, label);
  }
});
test("bin/test-abstract-node: run-file with TEST_COMPUTE_NODE=nope exits 2 naming the node, not the usage", () => {
  const r = cliRun(["run-file"].concat(RUN_FILE_OK), "nope");
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /test-abstract-node: .*nope/);
  assert.doesNotMatch(r.stderr, /usage:/);
});
caseEnd();

// The child: runFile with child_process.spawnSync replaced, answering the marks the started script would get.
const RUN_FILE_DRIVER = [
  "const [mod, root, extra] = process.argv.slice(1);",
  "const cp = require('node:child_process');",
  "const seen = [];",
  "cp.spawnSync = (cmd, args, opts) => { seen.push({ cmd, cwd: opts && opts.cwd, env: (opts && opts.env) || process.env }); return { status: 0 }; };",
  "const req = Object.assign({ wt: root, rel: 'tests/x.sh', timeout: 5, logdir: root, seq: 1, cwd: root }, JSON.parse(extra));",
  "const ret = require(mod).runFile(req);",
  "const starts = seen.map((s) => ({ cmd: s.cmd, inRequestCwd: s.cwd === root,",
  "  marks: Object.fromEntries(Object.entries(s.env).filter(([k]) => k.startsWith('TANF_'))) }));",
  "process.stdout.write(JSON.stringify({ ret, starts }));",
].join("\n");
const PROC_BASH = path.resolve("/tanf-proc/bash");
const BASE_BASH = path.resolve("/tanf-base/bash");
// runFileStart(mod, extra) -> {cmd, inRequestCwd, marks}: the one start runFile made, marks being its TANF_* env;
// process.env holds TANF_PROC and an AGENTS_BASH_PATH of PROC_BASH.
function runFileStart(mod, extra) {
  const root = fixtureRoot(null);
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: root, AGENTS_BASH_PATH: PROC_BASH, TANF_PROC: "proc", TANF_BOTH: "proc" });
  for (const k of ["TEST_COMPUTE_NODE", "CLAUDE_PROJECT_DIR"]) delete env[k];
  const r = spawnSync(process.execPath, ["-e", RUN_FILE_DRIVER, mod, root, JSON.stringify(extra)],
    { cwd: root, env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, `driver failed: ${r.stdout}${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ret, 0);
  assert.equal(out.starts.length, 1, "runFile starts one script");
  return out.starts[0];
}

caseBegin("run-file-base-env-replaces-process-env", "bin/lib/test-compute-node/local.js");
test("runFile: with request.baseEnv the child gets baseEnv + request.env and nothing of process.env", () => {
  const extra = { baseEnv: { PATH: "x", TANF_BASE: "base", TANF_BOTH: "base" }, env: { TANF_BOTH: "request", TANF_REQ: "request" } };
  for (const mod of [LOCAL, ABSTRACT]) {
    assert.deepEqual(runFileStart(mod, extra).marks, { TANF_BASE: "base", TANF_BOTH: "request", TANF_REQ: "request" }, path.basename(mod));
  }
});
caseEnd();

caseBegin("run-file-base-env-picks-the-bash", "bin/lib/test-compute-node/local.js");
test("runFile: with request.baseEnv its AGENTS_BASH_PATH picks the bash, never process.env's, and the script starts in request.cwd", () => {
  for (const mod of [LOCAL, ABSTRACT]) {
    const name = path.basename(mod);
    const start = runFileStart(mod, { baseEnv: { PATH: "x", AGENTS_BASH_PATH: BASE_BASH } });
    assert.equal(start.cmd, BASE_BASH, name);
    assert.equal(start.inRequestCwd, true, name);
    assert.equal(runFileStart(mod, { baseEnv: { PATH: "x" } }).cmd, "bash", `${name}: a baseEnv without the key`);
  }
});
caseEnd();

caseBegin("run-file-without-base-env-keeps-process-env", "bin/lib/test-compute-node/local.js");
test("runFile: without request.baseEnv the child gets process.env + request.env, as before", () => {
  for (const mod of [LOCAL, ABSTRACT]) {
    const start = runFileStart(mod, { env: { TANF_BOTH: "request" } });
    assert.deepEqual(start.marks, { TANF_PROC: "proc", TANF_BOTH: "request" }, path.basename(mod));
    assert.equal(start.cmd, PROC_BASH, path.basename(mod));
  }
});
caseEnd();

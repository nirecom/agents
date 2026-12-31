"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, fixture, scope:issue-specific, issue-3115
// #3115: one scenario, several ways a run reaches the hook. A route runs a selection and says which
// paths passed, failed, skipped or could not run; the counts always follow the lists.

const F = require("../../lib/run-tests-outcome-fixture");
const D = require("./drive");

const REAL = ["tests/hooks/feature-2472-run-tests-evidence.js", "tests/hooks/feature-2472-test-file-path.js", "tests/hooks/feature-2688-legacy-state.js"];
const list = (v) => v || [];

// res: { pass, fail, skip: [path], unrun: [{path, missing}], hits, hitCount, o: placeOutcome overrides }
function contractOf(res) {
  const c = { pass: list(res.pass).length, fail: list(res.fail).length, skip: list(res.skip).length, unrunnable: list(res.unrun).length };
  if (res.hitCount !== undefined) c.hits = res.hitCount;
  return c;
}

function outcomeArgs(cwd, seq, args, res) {
  const unrunOnly = list(res.unrun).length > 0 && list(res.fail).length === 0;
  // The worker's summary: a missing test file is counted, never named as a runtime.
  const noFile = list(res.unrun).filter((u) => u.missing === "test file").length;
  const runtimes = [...new Set(list(res.unrun).map((u) => u.missing))].filter((m) => m !== "test file").join(",");
  const summary = `${noFile > 0 ? `Missing test files: ${noFile}; ` : ""}${runtimes ? `Missing runtimes: ${runtimes} (1 file); ` : ""}fixture`;
  return Object.assign({
    seq, cwd, testArgs: args, contract: contractOf(res), failing: list(res.fail), hits: list(res.hits),
    skipped: res.skip, unrunnableTests: res.unrun, failingExits: res.exits,
  }, unrunOnly ? { status: "unrunnable", exitCode: 77, summary } : {}, res.o || {});
}

// place(sid, cwd, seq, args, res) — one dispatch, ingested by the next Bash call. A seq lower than an
// ingested one is a late outcome.
function place(sid, cwd, seq, args, res) {
  const stem = F.placeOutcome(sid, outcomeArgs(cwd, seq, args, res));
  const out = F.hook(sid, "git status", 0, "");
  if (!F.isIngested(sid, stem)) throw new Error(`fixture: ${stem} was not ingested`);
  return out;
}

function stdoutRun(sid, args, res) {
  const c = contractOf(res);
  const lines = [].concat(
    list(res.pass).map((p) => `PASS: ${p}`), list(res.skip).map((p) => `SKIP: ${p}`),
    list(res.fail).map((p) => `FAIL: ${p} (exit ${(res.exits || {})[p] ?? 1})`), list(res.unrun).map((u) => `UNRUNNABLE: ${u.path} (missing: ${u.missing})`),
    list(res.unrun).map((u) => `Missing runtimes: ${u.missing} (1 file)`).slice(0, 1),
    [`RUN_CONTRACT: PASS=${c.pass} FAIL=${c.fail} SKIP=${c.skip} EXECUTED=${c.pass + c.fail + c.skip} UNRUNNABLE=${c.unrunnable} TIMEOUT=0`]);
  const exit = c.fail > 0 ? 1 : (c.pass === 0 ? 77 : 0);
  return F.hook(sid, `bash ${F.ROOT_FWD}/tests/run-all.sh ${args.join(" ")}`.trim(), exit, `${lines.join("\n")}\n`, F.ROOT_FWD);
}

// route(kind) — "dispatch": one unchanged tree; "version": the tree changes before every run;
// "null": no merge base, so no input_version; "stdout": run-all called directly in this checkout.
function route(kind, sid0) {
  const sid = sid0 || D.session(`r-${kind}`);
  if (kind === "stdout") {
    return { kind, sid, cwd: F.ROOT_FWD, A: REAL[0], B: REAL[1], C: REAL[2], run: (args, res) => stdoutRun(sid, args, res) };
  }
  const cwd = D.repo(kind === "null" ? { branch: "topic" } : undefined);
  let seq = 100;
  return {
    kind, sid, cwd, A: D.A, B: D.B, C: D.C,
    run(args, res) {
      seq += 1;
      if (kind === "version") F.writeFiles(cwd, { "untracked.txt": `run ${seq}\n` });
      return place(sid, cwd, seq, args, res);
    },
    late: (n, args, res) => place(sid, cwd, n, args, res),
  };
}

// want(label, r, status, failing) — the verdict of the session after its last run.
function want(label, r, status, failing) {
  F.check(`${label} [${r.kind}]: ${status}, failing ${JSON.stringify(failing)}`, () => {
    F.eq([F.runTests(r.sid).status, D.failing(r.sid) || []], [status, failing.slice().sort()], "[status, failing_tests]");
  });
}
const open = (sid) => F.runTests(sid).run_parts_open;
function wantOpen(label, r, isOpen) {
  F.check(`${label} [${r.kind}]: run_parts_open ${isOpen ? "names a factor" : "is empty"}`, () => {
    const o = open(r.sid);
    if (isOpen) return Array.isArray(o) && o.length > 0 ? null : `run_parts_open=${F.show(o)}`;
    return o === undefined || o === null || (Array.isArray(o) && o.length === 0) ? null : `run_parts_open=${F.show(o)}`;
  });
}

module.exports = { route, place, outcomeArgs, stdoutRun, want, wantOpen, open };

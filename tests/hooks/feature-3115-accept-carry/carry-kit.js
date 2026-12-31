"use strict";
// Tests: hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, run-tests, baseline, accept-sentinel, fixture, scope:issue-specific, issue-3115
// #3115 kit: a session whose runs reach run_tests through the real hook, are classified by the real
// `record` CLI and accepted by the real handler, so a later run meets the records those writers left.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const R = require("../feature-2688-run-parts/route");
const O = require("../../lib/run-tests-outcome-fixture");

const C = "tests/t-c.js";
const RUNTIME = "pwsh";
const CLI = path.join(O.ROOT, "bin", "workflow", "run-tests-baseline-evidence");

module.exports = (X) => {
  process.env.DEFAULT_BRANCHES = "main,master";
  let n = 0;

  const cli = (args) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: X.TMP, encoding: "utf8", timeout: 60000 });
    return { rc: r.status, out: String(r.stdout || "").replace(/\r/g, ""), err: String(r.stderr || "") };
  };

  // session(label, extra) -> s: a fresh session on its own repo, run_tests next. s.run is the next dispatch,
  // s.late one dispatched before every s.run.
  let baseRepo = null;
  function session(label, extra) {
    if (baseRepo === null) {
      baseRepo = X.repo().dir;
      X.commit(baseRepo, "unrelated test", { [C]: "\"use strict\";\n" });
    }
    const dir = path.join(X.TMP, `kit-${++n}`);
    fs.cpSync(baseRepo, dir, { recursive: true });
    const sid = `f3115-${label.replace(/[^a-z0-9]+/gi, "-")}-${n}-${process.pid}`;
    X.F.seed(sid, [...X.F.completeRange("workflow_init", "run_tests"), ...(extra || [])]);
    return handle(sid, dir, 100);
  }
  function handle(sid, dir, from) {
    let seq = from;
    let lateSeq = 0;
    return {
      sid, dir,
      run: (args, res) => R.place(sid, dir, ++seq, args, res),
      late: (args, res) => R.place(sid, dir, ++lateSeq, args, res),
      nextSeq: () => ++seq,
    };
  }

  // The records and the repo of a session, put back byte for byte: the accepted state is built once per
  // kind by the real writers, then every case starts from that snapshot.
  const STATE = process.env.WORKFLOW_STATE_DIR;
  const owned = (s) => fs.readdirSync(STATE).filter((f) => f.startsWith(s.sid));
  function snapshot(s) {
    const at = path.join(X.TMP, `snap-${++n}`);
    fs.cpSync(s.dir, path.join(at, "repo"), { recursive: true });
    for (const f of owned(s)) fs.cpSync(path.join(STATE, f), path.join(at, "state", f), { recursive: true });
    return () => {
      for (const f of owned(s)) fs.rmSync(path.join(STATE, f), { recursive: true, force: true });
      fs.cpSync(path.join(at, "state"), STATE, { recursive: true });
      fs.rmSync(s.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      fs.cpSync(path.join(at, "repo"), s.dir, { recursive: true });
      return handle(s.sid, s.dir, 101);
    };
  }

  // rowOf - one 9-column classification line; count / head are its new failure lines.
  const rowOf = (x) => [x.path, x.cls || "undetermined", x.detail || "unrunnable-at-base", String((x.head || []).length),
    JSON.stringify(x.head || []), x.obs || "not-observed", "1", x.scope || "-", x.digest || "-"].join("\t");
  const failingList = (s) => cli(["failing", "--session", s.sid]);
  // classify(s, specs) -> {rc, out, err} of `record`; scope and digest come from the test-diff-scope CLI.
  function classify(s, specs) {
    const f = failingList(s);
    const m = /^SEQ=(\S+)/m.exec(f.out);
    assert.ok(m, `failing printed SEQ=: rc=${f.rc} ${f.out} ${f.err}`);
    const rows = X.classified(s.dir, specs).map((r, i) => Object.assign(r, specs[i].force || {}));
    const file = path.join(X.TMP, `${s.sid}-${++n}.tsv`);
    fs.writeFileSync(file, rows.map(rowOf).join("\n") + "\n");
    return cli(["record", "--session", s.sid, "--seq", m[1], "--classification", file, "--head", X.git(s.dir, "rev-parse", "HEAD")]);
  }

  // The four ways a failing or UNRUNNABLE test is settled. path: the test, spec: its classification row.
  const KINDS = {
    proof: { path: X.T_UND, basis: "baseline-preexisting", spec: { path: X.T_UND, cls: "preexisting", detail: "base-fail", obs: "observed" } },
    auto: { path: X.T_OUT, basis: "baseline-auto-accepted", spec: { path: X.T_OUT } },
    block: { path: X.T_IN, basis: X.BLOCK_BASIS, spec: { path: X.T_IN } },
    unrunnable: { path: X.T_IN, basis: "unrunnable-accepted" },
  };
  const failRes = (p) => ({ fail: [p], exits: { [p]: 1 } });
  const unrunRes = (p, missing) => ({ unrun: [{ path: p, missing: missing || RUNTIME }] });
  const badRes = (kind) => (kind === "unrunnable" ? unrunRes(KINDS[kind].path) : failRes(KINDS[kind].path));
  function userAccept(s) {
    const a = X.accept(s.sid, s.dir);
    assert.strictEqual(a.unapplied, "", `accept: ${a.unapplied}`);
    return a;
  }
  // settle(s, kind) - judge and accept the failure the last run left.
  function settle(s, kind) {
    if (kind === "unrunnable") return userAccept(s);
    const r = classify(s, [KINDS[kind].spec]);
    if (kind === "block") return userAccept(s);
    return r;
  }
  const snaps = {};
  function accepted(kind, label) {
    if (!snaps[kind]) {
      const first = session(`accepted-${kind}`);
      first.run([KINDS[kind].path], badRes(kind));
      settle(first, kind);
      snaps[kind] = snapshot(first);
    }
    const s = snaps[kind]();
    assert.deepStrictEqual(verdict(s).slice(0, 2), ["complete", KINDS[kind].basis], `fixture ${label}: the ${kind} accept completed run_tests`);
    return Object.assign(s, { kind, path: KINDS[kind].path });
  }

  const note = (s) => X.F.mod("hooks/lib/run-tests-completion-note.js").readCompletionNote(s.sid);
  const verdict = (s) => { const e = X.rt(s.sid); return [e.status, e.completion_basis ?? null, note(s)]; };
  const failing = (s) => (X.rt(s.sid).failing_tests || []).slice().sort();
  const acceptsOf = (s, p) => { const v = X.rt(s.sid).failure_accepts; return (Array.isArray(v) ? v : []).filter((e) => e && e.path === p); };
  const annotate = (s, key, value) => X.F.append(s.sid, [X.ann(key, value)]);
  const pendingOn = (s, paths, label) =>
    assert.deepStrictEqual([X.rt(s.sid).status, failing(s)], ["pending", paths.slice().sort()], label);
  // kept(s, fn) - what fn leaves the verdict and the disclosure as they were.
  function kept(s, fn, label) {
    const before = verdict(s);
    fn();
    assert.deepStrictEqual(verdict(s), before, label);
  }

  return { C, RUNTIME, KINDS, O, cli, session, snapshot, failingList, classify, settle, accepted, badRes, failRes, unrunRes, userAccept,
    verdict, note, failing, acceptsOf, annotate, pendingOn, kept };
};

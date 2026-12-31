"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js
// Tags: TL2, run-tests, baseline, run-parts, boundary, scope:issue-specific, issue-3115
// #3063 C1 / #3115: over MAX_PARTS the parts that hold nothing open leave the window first, whatever
// their input_version; only when every part still holds something is the oldest dropped and the
// pusher marked truncated. A full run rebuilds the window.
// The case markers sit in the dispatcher (feature-2912-baseline-gaps.js).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");

const WINDOW = 50;

module.exports = ({ test, after, TMP, A, B, part, sid, ann, entry, appendEvents, recordParts }) => {
  const savedBranches = process.env.DEFAULT_BRANCHES;
  process.env.DEFAULT_BRANCHES = "main,master";
  after(() => {
    if (savedBranches === undefined) delete process.env.DEFAULT_BRANCHES;
    else process.env.DEFAULT_BRANCHES = savedBranches;
  });
  const REPO = path.join(TMP, "repo").replace(/\\/g, "/");
  fs.mkdirSync(REPO);
  gitInit(REPO);
  // The paths exist, so no failure closes as deleted.
  const OPEN = Array.from({ length: WINDOW }, (_, i) => `tests/bin/open-${i}.sh`);
  fs.mkdirSync(path.join(REPO, "tests", "bin"), { recursive: true });
  for (const p of [A, B, ...OPEN]) fs.writeFileSync(path.join(REPO, p), "exit 0\n");
  for (const args of [["config", "user.email", "t@example.invalid"], ["config", "user.name", "t"],
    ["checkout", "-q", "-b", "main"], ["add", "-A"], ["commit", "-q", "-m", "base"]]) {
    const g = spawnSync("git", ["-C", REPO, ...args], { encoding: "utf8", timeout: 30000 });
    if (g.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${g.stderr || g.error}`);
  }

  const start = (label) => {
    const id = sid(label);
    appendEvents(id, [{ kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" }]);
    return id;
  };
  const setParts = (id, parts) => appendEvents(id, [ann("run_parts", parts)]);
  // rec - one recordParts call on the fixture repo, its run_parts persisted as record-run does.
  function rec(id, args, executed, failing = []) {
    const contract = { pass: executed - failing.length, fail: failing.length, skip: 0, executed, unrunnable: 0, timeout: 0 };
    const r = recordParts({ sessionId: id, part: { args, root: REPO, cwd: REPO, results: null },
      run: { trusted: true, contract, failing, exits: {}, hitCount: 0, hitSummary: [], unrunnable: 0 } });
    setParts(id, r.runParts);
    return r;
  }
  const greens = (n, iv) => Array.from({ length: n }, () => ({ ...part([B], [], {}), root: REPO, input_version: iv }));
  function pad(id, n) {
    const prev = entry(id).run_parts;
    setParts(id, prev.concat(greens(n, prev[prev.length - 1].input_version)));
  }
  const truncatedIn = (r) => r.runParts.filter((e) => e.truncated === true).length;
  const failingOf = (r) => (r.merged && r.merged.failingTests) || [];
  const holds = (r, e) => r.runParts.some((x) => x.input_version === e.input_version && x.failing.includes(A));

  // overflow - a red first part, then WINDOW proven greens of b.
  function overflow(label, args, executed) {
    const id = start(label);
    const first = rec(id, args, executed, [A]);
    pad(id, WINDOW - 1);
    const r = rec(id, [B], 1);
    assert.ok(r.runParts.length <= WINDOW, `the window is capped: ${r.runParts.length}`);
    return { first, r };
  }
  function staysInWindow({ first, r }) {
    assert.equal(holds(r, first.runParts[0]), true, "the red part is still in the window");
    assert.equal(truncatedIn(r), 0, "a green part left instead, so nothing is truncated");
    assert.deepEqual(failingOf(r), [A]);
  }

  const groups = {};
  groups.unknownFailure = () => {
    const o = overflow("ovf-unknown", ["tests/bin"], 3);
    assert.equal(o.first.selection, "unknown");
    staysInWindow(o);
    assert.ok(o.r.merged.open, `the unknown part holds run_tests open: ${JSON.stringify(o.r.merged)}`);
  };

  groups.provenFailure = () => {
    const o = overflow("ovf-proven", [A], 1);
    assert.deepEqual(o.first.selection, [A]);
    staysInWindow(o);
  };

  groups.exactlyMax = async (t) => {
    for (const [label, args, executed] of [["unknown", ["tests/bin"], 3], ["proven", [A], 1]]) {
      await t.test(label, () => {
        const id = start(`edge-${label}`);
        rec(id, args, executed, [A]);
        pad(id, WINDOW - 2);
        const r = rec(id, [B], 1);
        assert.equal(r.runParts.length, WINDOW, "nothing is pushed out");
        assert.equal(truncatedIn(r), 0);
        assert.deepEqual(failingOf(r), [A]);
      });
    }
  };

  groups.anotherVersion = () => {
    const iv = rec(start("iv"), [B], 1).runParts[0].input_version;
    assert.equal(typeof iv, "string", "fixture: the repo has an input_version");
    const id = start("ovf-other");
    const red = { ...part([A], [A], {}), root: REPO, input_version: "iv-other" };
    setParts(id, [red].concat(greens(WINDOW - 1, iv)));
    staysInWindow({ first: { runParts: [red] }, r: rec(id, [B], 1) });
  };

  groups.fullRebuild = () => {
    const id = start("ovf-rebuild");
    const iv = rec(start("iv-rebuild"), [B], 1).runParts[0].input_version;
    setParts(id, OPEN.map((p) => ({ ...part([p], [p], {}), root: REPO, input_version: iv })));
    const over = rec(id, [B], 1, [B]);
    assert.equal(over.runParts.length, WINDOW);
    assert.equal(over.runParts[over.runParts.length - 1].truncated, true, "no part was closed, so the pusher is truncated");
    const full = rec(id, [], 3);
    assert.deepEqual(full.runParts.map((e) => e.selection), ["full"]);
    assert.equal(truncatedIn(full), 0);
    assert.deepEqual(failingOf(full), []);
    const next = rec(id, [B], 1);
    assert.equal(truncatedIn(next), 0);
    assert.deepEqual(failingOf(next), [], "nothing from before the rebuild holds run_tests");
  };

  return Object.fromEntries(Object.entries(groups).map(([k, fn]) => [k, (name) => test(name, fn)]));
};

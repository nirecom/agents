"use strict";
// History and classification cases of tests/bin/feature-2708-moved-paths.js (#2708).

const assert = require("node:assert");
const { test } = require("node:test");
const { FULL_CASES, SPARSE_CASES, MANY, LOG_FAILED, api, row, picked, makeIo, load } = require("./fixtures");

const logCalls = (calls) => calls.filter((c) => c.args.includes("log"));

function completeChecks(F) {
  for (const { name, want } of FULL_CASES) {
    test(`classifyPath on a complete history: ${name}`, () => {
      const classifyPath = api("classifyPath");
      assert.deepStrictEqual(picked(classifyPath(want.path, load(F.repo))), want, name);
    });
  }
}

function loadChecks(F) {
  test("loadHistory: a complete history", () => {
    const history = load(F.repo);
    assert.deepStrictEqual({ complete: history.complete, reason: history.reason, head: history.head }, { complete: true, reason: "", head: F.head });
  });

  test("loadHistory and classifyPaths read the log once, with a time limit", () => {
    const loadHistory = api("loadHistory");
    const { io, calls } = makeIo();
    api("classifyPaths")(FULL_CASES.map((c) => c.want.path), loadHistory({ repoRoot: F.repo }, io));
    assert.strictEqual(logCalls(calls).length, 1);
    assert.ok(logCalls(calls)[0].opts.timeoutMs > 0, "git log has a time limit");
  });
}

function incompleteChecks(F) {
  const timedOut = () => ({ status: null, stdout: "", stderr: "", signal: "SIGTERM", error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }) });
  const skipped = (kind) => (real) => ({ ...real, stderr: `warning: ${kind} rename detection was skipped due to too many files.\n` });
  const unreadable = { "bin/keep.js": ["exists"], "bin/plain-old.js": ["unknown"], "hooks/gone.js": ["unknown"], "bin/never.js": ["unknown"] };
  const partlyRead = { ...unreadable, "bin/plain-old.js": ["moved", "bin/plain-new.js"] };
  const cases = [
    { name: "git log fails", onLog: LOG_FAILED, reason: "git-log-failed", states: unreadable },
    { name: "git log times out", onLog: timedOut, reason: "git-log-timeout", states: unreadable },
    { name: "git skipped exhaustive rename detection", onLog: skipped("exhaustive"), reason: "rename-detection-skipped", states: partlyRead },
    { name: "git skipped inexact rename detection", onLog: skipped("inexact"), reason: "rename-detection-skipped", states: partlyRead },
    { name: "shallow clone", dir: F.shallow, reason: "shallow",
      states: { "bin/keep.js": ["exists"], "bin/late-old.js": ["moved", "bin/late-new.js"], "hooks/late-gone.js": ["unknown"], "hooks/gone.js": ["unknown"], "bin/never.js": ["unknown"] } },
  ];
  for (const { name, onLog, dir = F.repo, reason, states } of cases) {
    test(`incomplete history: ${name}`, () => {
      const history = load(dir, onLog);
      assert.deepStrictEqual({ complete: history.complete, reason: history.reason }, { complete: false, reason }, name);
      for (const [p, [state, target = null]] of Object.entries(states)) {
        const want = row(p, state, target, state === "unknown" ? reason : "");
        assert.deepStrictEqual(picked(api("classifyPath")(p, history)), want, `${name}: ${p}`);
      }
    });
  }
}

// `gone` or a wrong `moved` would make a living file's issue a candidate for closing.
function sparseChecks(F) {
  for (const { name, want } of SPARSE_CASES) {
    test(`sparse checkout: ${name}`, () => {
      assert.deepStrictEqual(picked(api("classifyPath")(want.path, load(F.sparse))), want, name);
    });
  }

  test("sparse checkout: only a tracked path that is not on disk turns unknown, without a git call per path", () => {
    const { io, calls } = makeIo();
    const history = api("loadHistory")({ repoRoot: F.sparse }, io);
    const loaded = calls.length;
    const want = [
      row("bin/plain-new.js", "unknown", null, "not-on-disk"), row("bin/keep.js", "exists"), row("hooks/gone.js", "gone"),
      row("bin/bulk-1-old.js", "moved", "hooks/bulk-1-new.js"), row("docs/deep/ref/item.md", "ambiguous", null, MANY),
    ];
    const got = api("classifyPaths")(want.map((w) => w.path), history);
    assert.deepStrictEqual([...got.values()].map(picked), want);
    assert.strictEqual(calls.filter((c) => c.args.includes("ls-files")).length, 1, "the tracked files are listed once");
    assert.strictEqual(calls.length, loaded, "classifying starts no command");
  });

  test("sparse checkout: not-on-disk comes before the reason of an incomplete history", () => {
    const history = load(F.sparse, LOG_FAILED);
    assert.deepStrictEqual(picked(api("classifyPath")("bin/plain-new.js", history)), row("bin/plain-new.js", "unknown", null, "not-on-disk"));
  });
}

function manyPathsChecks(F) {
  test("classifyPaths: one entry per path, in first-seen order, equal to classifyPath", () => {
    const history = load(F.repo);
    const paths = ["hooks/gone.js", "bin/keep.js", "hooks/gone.js", "bin/plain-old.js"];
    const map = api("classifyPaths")(paths, history);
    assert.deepStrictEqual([...map.keys()], ["hooks/gone.js", "bin/keep.js", "bin/plain-old.js"]);
    for (const [p, got] of map) assert.deepStrictEqual(got, api("classifyPath")(p, history), p);
  });
}

module.exports = { completeChecks, loadChecks, incompleteChecks, sparseChecks, manyPathsChecks };

"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/split.js, skills/run-tests/scripts/run-tests-driver/dispatch.js, skills/run-tests/scripts/run-tests-driver/settle.js, skills/run-tests/scripts/run-tests-driver/select.js
// Tags: TL2, run-tests, skill-driver, worker-dispatch, run-parts, error-path, scope:issue-specific, issue-3331
// #3331: a split whose record, control directory or payload fails stops, and the same call goes on once the
// cause is gone: cases of ../feature-3331-drivers-workflow-run-tests-split.js, called outside any case of its own.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { H, ITEMS, short, range } = require("./kit");

module.exports = function cases(X) {
  const { begin, selected, work, call } = X;
  const TWO = range(0, ITEMS + 1);
  const point = {
    select: (s, env) => call(s, "select", { input: { tests: [] } }, env),
    dispatch: (s, env) => call(s, "dispatch", { input: { tests: TWO } }, env),
    repeat: (s, env) => call(s, "dispatch", {}, env),
    settle: (s, env) => call(s, "settle", { result: "pass" }, env),
  };
  // Each way to a split: the session right before the call that dispatches a part.
  function toSelect() {
    const s = begin();
    X.tier1(X.dir, ...TWO);
    H.assertAction(call(s, "start"), "judge");
    return s;
  }
  function toDispatch() {
    const { s, r } = selected([short(0)]);
    work(s, r);
    return s;
  }
  function inSplit() {
    const { s, r } = selected(TWO);
    work(s, r);
    return s;
  }

  // locked(s, fn): another live process holds the lock of the workflow state, so that no write gets through.
  function locked(s, fn) {
    const lock = path.join(X.W.stateDir, `${s.sid}.json.lock`);
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString(), token: "fixture" }));
    try {
      return fn();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }
  // unreadable(): the environment in which the control directory of a session cannot be listed.
  function unreadable() {
    const file = path.join(X.W.tmp, "no-list.js");
    fs.writeFileSync(file, `const fs = require("node:fs");
const real = fs.readdirSync;
fs.readdirSync = (dir, ...rest) => {
  if (/\\.control$/.test(String(dir))) throw Object.assign(new Error("EACCES: fixture"), { code: "EACCES" });
  return real(dir, ...rest);
};
`);
    return { NODE_OPTIONS: `--require "${H.fwd(file)}"` };
  }

  function unwritten() {
caseBegin("split-record-cannot-be-written", "skills/run-tests/scripts/run-tests-driver/split.js");
    for (const [name, at] of [["select", toSelect], ["dispatch", toDispatch]]) {
      test(`a record that cannot be written stops ${name} before any dispatch, and the same call goes on later`, () => {
        const s = at();
        locked(s, () => X.blockedAsIs(s, () => point[name](s)));
        assert.deepStrictEqual(X.record(s), []);
        X.middle(point[name](s), 1, 2, ITEMS);
      });
    }
caseEnd();
  }

  function unseen() {
caseBegin("split-control-directory-cannot-be-listed", "skills/run-tests/scripts/run-tests-driver/split.js");
    for (const [name, at, numbers] of [
      ["select", toSelect, [1, 2, ITEMS]], ["dispatch", toDispatch, [1, 2, ITEMS]], ["repeat", inSplit, [1, 2, ITEMS]], ["settle", inSplit, [2, 2, 1]],
    ]) {
      test(`dispatches that cannot be seen stop ${name}, and the same call goes on later`, () => {
        const s = at();
        X.blockedAsIs(s, () => point[name](s, unreadable()));
        X.middle(point[name](s), ...numbers);
      });
    }
caseEnd();
  }

  function unpublished() {
caseBegin("split-payload-cannot-be-published", "skills/run-tests/scripts/run-tests-driver/dispatch.js");
    for (const [name, at, numbers] of [["select", toSelect, [1, 2, ITEMS]], ["settle", inSplit, [2, 2, 1]]]) {
      test(`a payload that cannot be published stops ${name} with the tests still recorded, and the same call goes on later`, () => {
        const s = at();
        const open = name === "select" ? TWO : TWO.slice(ITEMS);
        const before = X.payloads(s);
        const stdout = fs.readFileSync(path.join(X.W.tmp, "scripts", "paths", "stdout"), "utf8");
        X.stubs.paths.set({ stderr: "fixture failure", exit: 1 });
        try {
          H.assertNoGo(point[name](s));
        } finally {
          X.stubs.paths.set({ stdout });
        }
        assert.deepStrictEqual([X.payloads(s), X.recorded(s)], [before, open.slice().sort()]);
        X.waiting(s, "nothing was dispatched");
        X.middle(point[name](s), ...numbers);
      });
    }
caseEnd();
  }

  return { unwritten, unseen, unpublished };
};

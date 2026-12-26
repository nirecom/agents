"use strict";
// sweep-io.js cases of tests/bin/feature-2708-moved-paths.js (#2708): timeoutMs, input, env and `git -C`
// of the real `run`. The end-to-end sweep tests (close-gate, options, survey-flow) pass even when one of
// these is lost; they do fail when the exit status is lost or when gh, git or bash cannot start.

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const run = (...args) => require("../../../bin/sweep-issues/sweep-io.js").withDefaults({}).run(...args);

function timeLimitChecks() {
  test("run: a command over timeoutMs is stopped and gives ETIMEDOUT", () => {
    const got = run("bash", ["-c", "echo started; sleep 5; echo ended"], { timeoutMs: 1500 });
    assert.strictEqual(got.error && got.error.code, "ETIMEDOUT", JSON.stringify(got));
    assert.strictEqual(got.status, null);
    assert.ok(!got.stdout.includes("ended"), got.stdout);
  });

  test("run: a command within timeoutMs keeps its own status", () => {
    const got = run("bash", ["-c", "exit 7"], { timeoutMs: 60000 });
    assert.deepStrictEqual([got.error, got.status, got.signal], [undefined, 7, null]);
  });
}

function stdinChecks() {
  const JSON_TEXT = "{\"q\":\"\u65e5\u672c\"}\nlast";
  for (const [name, input, want] of [["given", JSON_TEXT, JSON_TEXT], ["left out", undefined, ""]]) {
    test(`run: stdin holds the input, then ends: ${name}`, () => {
      const got = run("bash", ["-c", "cat; echo '|end'"], { input, timeoutMs: 60000 });
      assert.strictEqual(got.stdout, `${want}|end\n`, got.stderr);
    });
  }
}

function envChecks() {
  test("run: env is added to the inherited environment and wins over it", (t) => {
    t.after(() => { for (const n of ["F2708_KEPT", "F2708_REPLACED"]) delete process.env[n]; });
    Object.assign(process.env, { F2708_KEPT: "kept", F2708_REPLACED: "old" });
    const got = run("bash", ["-c", 'echo "$F2708_KEPT $F2708_REPLACED $F2708_ADDED"'], { env: { F2708_REPLACED: "new", F2708_ADDED: "added" } });
    assert.strictEqual(got.stdout.trim(), "kept new added", got.stderr);
    assert.deepStrictEqual([process.env.F2708_REPLACED, process.env.F2708_ADDED], ["old", undefined], "the parent keeps its own");
  });
}

// MSYS_NO_PATHCONV turns off the conversion that Git Bash itself does, so only the one of run is left.
function gitDirectoryChecks() {
  const native = path.dirname(__dirname);
  const slashes = native.replace(/\\/g, "/");
  const posixForm = slashes.replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
  for (const [name, dir] of [["native", native], ["forward slashes", slashes], ["/drive/ form", posixForm]]) {
    test(`run: git -C accepts a directory in ${name}`, () => {
      const got = run("git", ["-C", dir, "rev-parse", "--show-prefix"], { env: { MSYS_NO_PATHCONV: "1" } });
      assert.strictEqual(got.status, 0, got.stderr);
      assert.strictEqual(got.stdout.trim(), "tests/bin/");
    });
  }
}

module.exports = { timeLimitChecks, stdinChecks, envChecks, gitDirectoryChecks };

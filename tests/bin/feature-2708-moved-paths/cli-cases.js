"use strict";
// CLI cases of tests/bin/feature-2708-moved-paths.js (#2708): moved-paths.js in a process of its own, with the real git.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { TARGET, SCRIPT } = require("./fixtures");

let seq = 0;
function issuesFile(F, text) {
  const file = path.join(F.tmp, `issues-${(seq += 1)}.json`);
  fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
  return file;
}
function cli(F, args) {
  assert.ok(fs.existsSync(SCRIPT), `${TARGET} does not exist`);
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", cwd: F.tmp, timeout: 60000 });
}
const outputRows = (stdout) => stdout.split("\n").filter((l) => l !== "" && !l.startsWith("#"));

function outputChecks(F) {
  test("CLI: writes the header and one row per path, title first, then body", () => {
    const file = issuesFile(F, [
      { number: 1, body: "hooks/gone.js and bin/plain-old.js, again bin/keep.js.", title: "bin/keep.js is broken" },
      { number: 2, title: "hooks/gone.js", body: "bin/never.js then hooks/lib/twin.js" },
    ]);
    const done = cli(F, ["--repo-root", F.repo, "--issues", file]);
    assert.strictEqual(done.status, 0, done.stderr);
    assert.strictEqual(done.stdout.split("\n")[0], `# moved-paths/1 head=${F.head} history=complete reason=-`);
    assert.deepStrictEqual(outputRows(done.stdout), [
      "bin/keep.js\texists\t-\t-",
      "hooks/gone.js\tgone\t-\t-",
      "bin/plain-old.js\tmoved\tbin/plain-new.js\t-",
      "bin/never.js\tnever-existed\t-\t-",
      "hooks/lib/twin.js\tambiguous\t-\tmultiple-targets",
    ]);
    assert.ok(!done.stderr.includes("WARNING:"), done.stderr);
  });

  test("CLI: no issue gives the header only", () => {
    const done = cli(F, ["--repo-root", F.repo, "--issues", issuesFile(F, [])]);
    assert.strictEqual(done.status, 0, done.stderr);
    assert.match(done.stdout, /^# moved-paths\/1 /);
    assert.deepStrictEqual(outputRows(done.stdout), []);
  });

  test("CLI: a shallow clone still exits 0, warns and names the way out", () => {
    const done = cli(F, ["--repo-root", F.shallow, "--issues", issuesFile(F, [{ number: 1, title: "t", body: "hooks/gone.js" }])]);
    assert.strictEqual(done.status, 0, done.stderr);
    assert.strictEqual(done.stdout.split("\n")[0], `# moved-paths/1 head=${F.head} history=incomplete reason=shallow`);
    assert.deepStrictEqual(outputRows(done.stdout), ["hooks/gone.js\tunknown\t-\tshallow"]);
    assert.ok(done.stderr.includes("WARNING: moved-paths: history incomplete (shallow)"), done.stderr);
    assert.ok(done.stderr.includes("git fetch --unshallow"), done.stderr);
  });
}

function usageChecks(F) {
  const cases = [
    { name: "no argument", args: () => [] },
    { name: "no --issues", args: () => ["--repo-root", F.repo] },
    { name: "no --repo-root", args: () => ["--issues", issuesFile(F, [])] },
    { name: "--issues without a value", args: () => ["--repo-root", F.repo, "--issues"] },
    { name: "issues file missing", args: () => ["--repo-root", F.repo, "--issues", path.join(F.tmp, "missing.json")] },
    { name: "issues file is not JSON", args: () => ["--repo-root", F.repo, "--issues", issuesFile(F, "not json {")] },
    { name: "issues file is not an array", args: () => ["--repo-root", F.repo, "--issues", issuesFile(F, { number: 1 })] },
  ];
  for (const { name, args } of cases) {
    test(`CLI: exit 2 and no output: ${name}`, () => {
      const done = cli(F, args());
      assert.strictEqual(done.status, 2, `${name}: ${done.stderr}`);
      assert.strictEqual(done.stdout, "", name);
    });
  }
}

module.exports = { outputChecks, usageChecks };

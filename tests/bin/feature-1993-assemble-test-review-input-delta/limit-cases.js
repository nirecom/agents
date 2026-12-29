"use strict";
// Private part of tests/bin/feature-1993-assemble-test-review-input-delta.js (Pattern A): the refusals of an
// empty input (20) and of a list over the code-point limit (21), and what does not count against that limit.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { ROOT, H_TARGETS, CHAR_MARGIN, git, write, writeMany, repo, run, runLimited, section,
  assertStopped, assertWritten, assertListed, recordReview } = require("../feature-1993-assemble-test-review-input/fixture");

exports.refusesEmpty = () => {
  test("no change at all -> exit 20, no output", () => {
    assertStopped(run(repo()), 20);
  });
  test("REVIEW_TESTS_FULL_SCAN=1 does not turn an empty input into a review -> exit 20", () => {
    assertStopped(run(repo(), { REVIEW_TESTS_FULL_SCAN: "1" }), 20);
  });
};

// D2: the code-point limit is CODEX_INPUT_CHAR_LIMIT (read from cli-exec-guard.sh, not copied here) minus the margin.
const guardSrc = fs.readFileSync(path.join(ROOT, "bin", "lib", "cli-exec-guard.sh"), "utf8");
const CHAR_LIMIT = Number((guardSrc.match(/^CODEX_INPUT_CHAR_LIMIT=(\d+)\s*$/m) || [])[1]) - CHAR_MARGIN;

exports.refusesOverLimit = () => {
  // reviewed(sid) — a session that already reviewed one test, so the next input is a delta.
  const reviewed = (sid) => {
    const dir = repo();
    write(dir, "tests/a.sh", "echo a\n");
    git(dir, "add", "tests/a.sh");
    recordReview(dir, sid);
    return dir;
  };
  const WIDE = `${"x".repeat(Math.ceil(CHAR_LIMIT / 3) + 1000)}\n`.repeat(3);
  test("#3337: a list longer than the code-point limit -> exit 21 naming the limit, no output, never truncated", () => {
    for (const { name, dir } of [{ name: "full", dir: repo() }, { name: "delta", dir: reviewed("f1993-atri-longlist-delta") }]) {
      writeMany(dir);
      const r = runLimited(dir, 300, `f1993-atri-longlist-${name}`);
      assertStopped(r, 21);
      assert.match(r.res.stdout, new RegExp(`^SCOPE=${name}$`, "m"));
      assert.match(r.res.stderr, /\b300\b/, `${name}: stderr names the code-point limit: ${r.res.stderr}`);
    }
  });
  test("#3337: only code points limit the list: the line limit of a plan review does not", () => {
    const dir = repo();
    const paths = writeMany(dir);
    assert.ok(paths.length > 5, "fixture: more targets than the plan-review line limit");
    const r = run(dir, { CODEX_REVIEW_MAX_PLAN_LINES: "5" });
    assertWritten(r);
    for (const p of paths) assert.ok(section(r.text, H_TARGETS).includes(p), p);
  });
  test("#2929: a full over tests far larger than either limit is one short list", () => {
    assert.ok(CHAR_LIMIT > 0, "fixture: CODEX_INPUT_CHAR_LIMIT read from bin/lib/cli-exec-guard.sh");
    const dir = repo();
    write(dir, "tests/wide.sh", WIDE);
    write(dir, "tests/long.sh", "echo x\n".repeat(400));
    git(dir, "add", "tests");
    const r = run(dir, { CODEX_REVIEW_MAX_PLAN_LINES: "100" });
    assertWritten(r);
    assertListed(r.text, "tests/wide.sh", { lines: 3, bytes: WIDE.length, state: "added" });
    assertListed(r.text, "tests/long.sh", { lines: 400, bytes: 2800, state: "added" });
  });
  test("#3337: a delta whose diff is past every limit is one short list too, never exit 21", () => {
    const sid = "f1993-atri-widedelta";
    const dir = reviewed(sid);
    write(dir, "tests/wide.sh", WIDE);
    git(dir, "add", "tests/wide.sh");
    const r = run(dir, { CODEX_REVIEW_MAX_DIFF_LINES: "1" }, sid);
    assertWritten(r);
    assert.match(r.res.stdout, /^SCOPE=delta$/m);
    assert.ok(section(r.text, H_TARGETS).includes("tests/wide.sh"));
    assert.ok(r.text.length < 5000, `no diff in the input: ${r.text.length} characters`);
  });
  test("a list over the limit in bytes but under it in code points -> exit 0, written whole", () => {
    const dir = repo();
    const rel = `tests/${String.fromCodePoint(0x3042).repeat(60)}.sh`;
    write(dir, rel, "echo x\n");
    git(dir, "add", "tests");
    const sid = "f1993-atri-kana";
    const whole = run(dir, {}, sid);
    assertWritten(whole);
    const chars = [...whole.text].length;
    assert.ok(Buffer.byteLength(whole.text, "utf8") > chars, "fixture: the byte length exceeds the limit");
    const r = runLimited(dir, chars, sid);
    assertWritten(r);
    assert.strictEqual(r.text, whole.text, "the list is written untruncated");
  });
};

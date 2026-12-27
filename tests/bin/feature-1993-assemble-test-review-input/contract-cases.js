"use strict";
// Private part of tests/bin/feature-1993-assemble-test-review-input.js (Pattern A): #1993, the three-section
// contract file and the refusals (20 empty, 21 over the limit, 22 unstaged or untracked).
// lang-check: ignore -- the non-ASCII path and body are the fixture under test.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { ROOT, CLI, TMP, H_TARGETS, H_DELETED, H_INVENTORY, CHAR_MARGIN, git, write, writeMany, repo, run, runLimited, section,
  assertStopped, assertWritten, recordReview, control } = require("./fixture");

const sentOf = (sid) => JSON.parse(fs.readFileSync(control(sid, "test-review-review-sent.json"), "utf8"));
const linesOn = (text, rel) => text.split("\n").filter((l) => l.includes(rel));
// assertListed(text, rel, {lines, bytes, state}) — one line of Review targets holds the path and its size;
// the sizes are free-standing numbers, state is "added" or "modified".
function assertListed(text, rel, { lines, bytes, state }) {
  const at = linesOn(section(text, H_TARGETS), rel);
  assert.strictEqual(at.length, 1, `${rel} is on one line: ${JSON.stringify(at)}`);
  const rest = at[0].replace(rel, "");
  assert.deepStrictEqual((rest.match(/\d+/g) || []).map(Number).sort((a, b) => a - b), [lines, bytes].sort((a, b) => a - b), at[0]);
  assert.deepStrictEqual(rest.match(/\b(added|modified)\b/g), [state], at[0]);
}

exports.fullListsPathsOnly = () => {
  test("#2929: full lists each target with lines, bytes and added/modified from the index, and no body", () => {
    const dir = repo({ "tests/edit.sh": "echo old\n" });
    const files = {
      "tests/add.sh": "echo LISTED-ONE\necho LISTED-TWO\necho LISTED-THREE\n",
      "tests/edit.sh": "echo LISTED-EDIT\necho LISTED-MORE\n",
      "tests/日本 語.sh": "echo LISTED-検索\n",
    };
    for (const [rel, body] of Object.entries(files)) write(dir, rel, body);
    git(dir, "add", "tests");
    const r = run(dir, {}, "f1993-atri-list");
    assertWritten(r);
    for (const [rel, body] of Object.entries(files)) {
      assertListed(r.text, rel, { lines: body.split("\n").length - 1, bytes: Buffer.byteLength(body), state: rel === "tests/edit.sh" ? "modified" : "added" });
    }
    assert.ok(!/LISTED-/.test(r.text), "no body anywhere in the input");
    assert.deepStrictEqual(sentOf("f1993-atri-list").must_read.slice().sort(), Object.keys(files).sort());
    const atMergeBase = git(dir, "rev-parse", "main:tests/edit.sh").trim();
    assert.deepStrictEqual(sentOf("f1993-atri-list").bases, { "tests/add.sh": "-", "tests/edit.sh": atMergeBase, "tests/日本 語.sh": "-" });
  });
  test("#2929: the base of a full stays the merge base after a branch commit and a staged change on top of it", () => {
    const dir = repo({ "tests/edit.sh": "echo old\n" });
    const atMergeBase = git(dir, "rev-parse", "main:tests/edit.sh").trim();
    write(dir, "tests/edit.sh", "echo committed on the branch\n");
    git(dir, "commit", "-q", "-am", "edit on the branch");
    write(dir, "tests/edit.sh", "echo staged on top\n");
    git(dir, "add", "tests/edit.sh");
    const r = run(dir, {}, "f1993-atri-branchbase");
    assertWritten(r);
    assert.match(r.res.stdout, /^SCOPE=full$/m);
    assert.deepStrictEqual(sentOf("f1993-atri-branchbase").bases, { "tests/edit.sh": atMergeBase });
  });
  test("#2929: the size is the index version where autocrlf makes the worktree longer", () => {
    const dir = repo();
    git(dir, "config", "core.autocrlf", "true");
    write(dir, "tests/crlf.sh", "echo one\r\necho two\r\n");
    git(dir, "add", "tests/crlf.sh");
    const r = run(dir);
    assertWritten(r);
    assertListed(r.text, "tests/crlf.sh", { lines: 2, bytes: 18, state: "added" });
  });
};

exports.deniedNames = () => {
  const names = ["tests/x/.env.js", "tests/prod.env", "tests/fixtures/key.pem"];
  // scene(sid) — every denied name and one plain test, staged at a first version.
  const scene = (body) => {
    const dir = repo();
    for (const rel of [...names, "tests/a.sh"]) write(dir, rel, body);
    git(dir, "add", "-f", "tests");
    return dir;
  };
  const assertWithheld = (r, sid) => {
    assertWritten(r);
    for (const rel of names) {
      const at = linesOn(r.text, rel);
      assert.strictEqual(at.length, 1, `${rel} is named once: ${JSON.stringify(at)}`);
      assert.match(at[0].replace(rel, ""), /\bwithheld\b/, `${rel} is marked withheld`);
    }
    assert.deepStrictEqual(sentOf(sid).dropped.slice().sort(), names.slice().sort());
  };
  test("#2929: full names the paths the MCP server refuses, Dropped from the start and not must_read", () => {
    const dir = scene("NAMEMARK-V1\n");
    // A name that only contains secret or token is readable, so it is a normal target.
    write(dir, "tests/secret-token-scan.sh", "NAMEMARK-V1\n");
    git(dir, "add", "tests/secret-token-scan.sh");
    const r = run(dir, {}, "f1993-atri-deny");
    assertWithheld(r, "f1993-atri-deny");
    assert.ok(!r.text.includes("NAMEMARK"));
    assert.deepStrictEqual(sentOf("f1993-atri-deny").must_read.slice().sort(), ["tests/a.sh", "tests/secret-token-scan.sh"]);
  });
  test("#2929: a delta names them the same way, and only the plain test is to be read", () => {
    const sid = "f1993-atri-denydelta";
    const dir = scene("NAMEMARK-V1\n");
    recordReview(dir, sid);
    for (const rel of names) write(dir, rel, "NAMEMARK-V2\n");
    write(dir, "tests/a.sh", "PLAIN-V2\n");
    git(dir, "add", "-f", "tests");
    const r = run(dir, {}, sid);
    assertWithheld(r, sid);
    assert.match(r.res.stdout, /^SCOPE=delta$/m);
    assert.ok(section(r.text, H_TARGETS).includes("tests/a.sh"));
    assert.ok(!/NAMEMARK|PLAIN-V2/.test(r.text), "no body and no diff in the input");
    assert.deepStrictEqual(sentOf(sid).must_read, ["tests/a.sh"]);
    assert.deepStrictEqual(Object.keys(sentOf(sid).bases || {}), ["tests/a.sh"], "no diff is made of a withheld test");
  });
};

exports.contractFromIndex = () => {
  test("one staged test -> exit 0, the three sections in order, the path listed", () => {
    const dir = repo();
    write(dir, "tests/a.sh", "echo ATRI-STAGED-BODY\n");
    git(dir, "add", "tests/a.sh");
    const r = run(dir);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    const t = r.text;
    assert.ok(t !== null, "output written");
    const order = [H_TARGETS, H_DELETED, H_INVENTORY].map((h) => t.indexOf(h));
    assert.ok(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], `section order: ${order}`);
    const targets = section(t, H_TARGETS);
    assert.ok(targets.includes("tests/a.sh"), "the staged test is a review target");
    assert.ok(!t.includes("ATRI-STAGED-BODY"), "the body is left for the reviewer to read");
    assert.ok(/^SCOPE=full$/m.test(r.res.stdout), `SCOPE is passed through on stdout: ${r.res.stdout}`);
  });
};

exports.committedAndEmptyWorktree = () => {
  test("first review (full) after a committed added test, nothing staged -> it is a review target", () => {
    const dir = repo();
    write(dir, "tests/c.sh", "echo ATRI-COMMITTED-BODY\n");
    git(dir, "add", "tests/c.sh");
    git(dir, "commit", "-q", "-m", "add c");
    const r = run(dir);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    const targets = section(r.text, H_TARGETS);
    assert.ok(targets.includes("tests/c.sh"), "a committed added test reaches Review targets");
    assertListed(r.text, "tests/c.sh", { lines: 1, bytes: 25, state: "added" });
  });
  test("an empty --worktree resolves the repository of the current directory", () => {
    const dir = repo();
    write(dir, "tests/a.sh", "echo ATRI-EMPTY-WT\n");
    git(dir, "add", "tests/a.sh");
    const out = path.join(TMP, "f1993-atri-emptywt-test-review.md");
    const res = spawnSync(process.execPath, [CLI, "--session", "f1993-atri-emptywt", "--worktree", "", "--output", out], {
      cwd: dir, encoding: "utf8", timeout: 60000,
      env: { ...process.env, DEFAULT_BRANCHES: "main", REVIEW_TESTS_FULL_SCAN: "" },
    });
    assert.strictEqual(res.status, 0, `rc ${res.status}: ${res.stderr}`);
    assert.ok(fs.readFileSync(out, "utf8").includes("tests/a.sh"), "the staged test of the cwd repo is the target");
  });
};

exports.refusesUnstaged = () => {
  test("a staged test edited again in the worktree only -> exit 22 naming the path, no output", () => {
    const dir = repo();
    write(dir, "tests/a.sh", "echo staged\n");
    git(dir, "add", "tests/a.sh");
    write(dir, "tests/a.sh", "echo edited after staging\n");
    const r = run(dir);
    assertStopped(r, 22);
    assert.ok(r.res.stderr.includes("tests/a.sh"), `stderr names the path: ${r.res.stderr}`);
  });
  test("an untracked test -> exit 22, no output", () => {
    const dir = repo();
    write(dir, "tests/new.sh", "echo new\n");
    const r = run(dir);
    assertStopped(r, 22);
    assert.ok(r.res.stderr.includes("tests/new.sh"), `stderr names the path: ${r.res.stderr}`);
  });
};

exports.deletedSection = () => {
  test("a staged deletion only -> exit 0, no review target, the path under Deleted", () => {
    const dir = repo({ "tests/old.sh": "echo old\n" });
    git(dir, "rm", "-q", "tests/old.sh");
    const r = run(dir);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    assert.ok(!section(r.text, H_TARGETS).includes("tests/"), "Review targets is empty");
    assert.ok(section(r.text, H_DELETED).includes("tests/old.sh"), "Deleted lists tests/old.sh");
  });
  test("first review (full) after a committed deletion, nothing staged -> Deleted holds the path", () => {
    const dir = repo({ "tests/old.sh": "echo old\n" });
    git(dir, "rm", "-q", "tests/old.sh");
    git(dir, "commit", "-q", "-m", "drop old test");
    const r = run(dir);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    assert.ok(section(r.text, H_DELETED).includes("tests/old.sh"), "a committed deletion reaches Deleted (C2)");
  });
  test("a test deleted on the merged-in side is not listed under Deleted", () => {
    const dir = repo({ "tests/gone.sh": "echo gone\n" });
    write(dir, "tests/own.sh", "echo own\n");
    git(dir, "add", "tests/own.sh");
    git(dir, "commit", "-q", "-m", "own");
    git(dir, "checkout", "-q", "main");
    git(dir, "rm", "-q", "tests/gone.sh");
    git(dir, "commit", "-q", "-m", "main drops gone");
    git(dir, "checkout", "-q", "feature/x");
    spawnSync("git", ["-C", dir, "merge", "-q", "--no-ff", "--no-commit", "main"], { encoding: "utf8" });
    assert.ok(fs.existsSync(path.join(dir, ".git", "MERGE_HEAD")), "fixture: mid-merge");
    assert.ok(!fs.existsSync(path.join(dir, "tests", "gone.sh")), "fixture: the merge removed tests/gone.sh");
    // Our own staged change keeps the input non-empty, so exit 20 (both sections empty) cannot mask the check.
    write(dir, "tests/own.sh", "echo own edited mid-merge\n");
    git(dir, "add", "tests/own.sh");
    const r = run(dir);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    assert.ok(section(r.text, H_TARGETS).includes("tests/own.sh"), "our own staged test is a review target");
    assert.ok(!section(r.text, H_DELETED).includes("tests/gone.sh"), "merge-incoming deletion dropped");
  });
};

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

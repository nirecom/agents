"use strict";
// Tests: bin/lib/test-review-input/path-list.js
// Tags: TL2, scope:issue-specific, issue-2929, review-tests, path-list, full-review, credential, git-index
// #2929 Step 19-7: the RT-2 input text. A full review lists its targets with the size of the index version, a delta
// review shows their diffs in a fence no body can close, and a path the MCP server refuses is only named.
// TL3 gap (what this test does NOT catch):
// - a reviewer reading the listed files through the MCP server
// - bin/assemble-test-review-input.js choosing full or delta (feature-1993-assemble-test-review-input*.js cover it)
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
process.env.DEFAULT_BRANCHES = "main";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-pathlist-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const PL = require(path.join(__dirname, "..", "..", "bin", "lib", "test-review-input", "path-list.js"));

function gitOk(repo, ...args) {
  assert.ok(repo && repo.startsWith(TMP), `fixture repo under TMP: ${repo}`);
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=f2929@example.com", "-c", "user.name=f2929", ...args], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
}
function write(repo, rel, text) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
}
// repo(tag) — main holds tests/old.sh; HEAD is feature/x at the same commit.
function repo(tag) {
  const dir = path.join(TMP, tag);
  gitInit(dir);
  gitOk(dir, "checkout", "-q", "-b", "main");
  write(dir, "tests/old.sh", "echo 1\n");
  gitOk(dir, "add", "-A");
  gitOk(dir, "commit", "-q", "-m", "base");
  gitOk(dir, "checkout", "-q", "-b", "feature/x");
  return dir;
}
const render = (over) => PL.render({ targets: [], refused: [], deleted: [], inventory: [], ...over });

caseBegin("full-targets-size-and-change", "bin/lib/test-review-input/path-list.js");
test("each target has the size of its index version and its change against the merge base", () => {
  const wt = repo("full");
  write(wt, "tests/old.sh", "echo 1\necho 2\n");
  write(wt, "tests/new.sh", "echo 1\necho 2\necho 3");
  write(wt, "tests/empty.sh", "");
  gitOk(wt, "add", "-A");
  gitOk(wt, "commit", "-q", "-m", "own commit");
  write(wt, "tests/old.sh", "only in the worktree\n".repeat(9));
  assert.deepStrictEqual(PL.fullTargets(wt, ["tests/old.sh", "tests/new.sh", "tests/empty.sh"]), [
    { rel: "tests/old.sh", lines: 2, bytes: 14, change: "modified" },
    { rel: "tests/new.sh", lines: 3, bytes: 20, change: "added" },
    { rel: "tests/empty.sh", lines: 0, bytes: 0, change: "added" },
  ]);
  assert.deepStrictEqual(PL.fullTargets(wt, []), []);
  assert.throws(() => PL.fullTargets(wt, ["tests/not-staged.sh"]), /git show :tests\/not-staged\.sh failed/);
});
caseEnd();

caseBegin("split-refused-keeps-order", "bin/lib/test-review-input/path-list.js");
test("denied names and paths outside the repository are refused, a missing file is not", () => {
  const wt = repo("split");
  write(wt, "tests/.env", "X=1\n");
  const rels = ["tests/old.sh", "tests/.env", "tests/fixture.pem", "../outside.sh", "tests/gone.sh"];
  assert.deepStrictEqual(PL.splitRefused(wt, rels), {
    readable: ["tests/old.sh", "tests/gone.sh"],
    refused: ["tests/.env", "tests/fixture.pem", "../outside.sh"],
  });
});
caseEnd();

caseBegin("render-full-review", "bin/lib/test-review-input/path-list.js");
test("a full review lists every target, names the refused ones and lists deleted tests and the inventory", () => {
  const text = render({
    targets: [{ rel: "tests/a.sh", lines: 2, bytes: 14, change: "added" }],
    refused: ["tests/.env"], deleted: ["tests/dead.sh"], inventory: ["tests/a.sh", "tests/b.sh"],
  });
  assert.deepStrictEqual(text.split("\n"), [
    "## Review targets", "", "Paths only: read each listed file in full before judging it.", "",
    "- tests/a.sh (2 lines, 14 bytes, added)",
    "- tests/.env (withheld: a denied name or outside the repository; do not read or judge it)", "",
    "## Deleted tests (paths only, do not Read)", "", "- tests/dead.sh", "",
    "## Test inventory (paths only)", "", "- tests/a.sh", "- tests/b.sh", "",
  ]);
});
test("nothing to review says (none) in every section", () => {
  assert.strictEqual((render({}).match(/^\(none\)$/gm) || []).length, 3);
});
caseEnd();

caseBegin("render-delta-review", "bin/lib/test-review-input/path-list.js");
test("a delta target is shown in a fence longer than any run of backticks in it, without the full-review line", () => {
  const rows = [
    ["plain", "+echo 1\n", "```"],
    ["a fence inside", "+```bash\n+x\n+```\n", "````"],
    ["a longer one", "+`````\n", "``````"],
  ];
  for (const [name, body, fence] of rows) {
    const text = render({ targets: [{ rel: "tests/a.sh", body, info: "diff" }] });
    assert.ok(text.startsWith(`## Review targets\n\n### tests/a.sh\n\n${fence}diff\n${body}${fence}\n\n## Deleted tests`), `${name}: ${text}`);
    assert.doesNotMatch(text, /Paths only: read each listed file/, name);
  }
});
caseEnd();

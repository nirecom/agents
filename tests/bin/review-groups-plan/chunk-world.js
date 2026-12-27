"use strict";
// Shared by tests/bin/review-groups-plan.js and tests/bin/mcp-review-input.js. No case markers. One fixture repo with
// every kind of change, and the chunks bin/lib/review-groups/chunks.sh makes of it (each mode runs once).
// lang-check: ignore -- the non-ASCII path is the fixture under test.

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const RUNNER = path.join(__dirname, "run-chunks.sh");
const fwd = (p) => p.replace(/\\/g, "/");
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
// The count of _cp_lines: a last line without a newline counts, no bytes are 0 lines.
const countLines = (text) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

const ODD = "docs/日本 語.md";
const SECRET = "keys/id_rsa.txt";
const SECRET_BODY = "fixture body that must stay unsent";
// path -> a line its full diff must hold
const FULL = {
  "a.md": "+read docs/new.md",
  "docs/new.md": "+moved text",
  "docs/old.md": "-moved text",
  "gone.md": "-deleted text",
  "no-newline.md": "\\ No newline at end of file",
  "picture.dat": "Binary files",
  "untracked file.md": "+untracked text",
  [ODD]: "+odd two",
};

function makeWorld(tmp) {
  const repo = path.join(tmp, "repo");
  gitInit(repo);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout.trim();
  };
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
  };
  const stage = (rel, body) => { write(rel, body); git("add", "-f", "--", rel); };
  const commit = (msg) => git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", msg);
  git("config", "core.autocrlf", "false");
  git("symbolic-ref", "HEAD", "refs/heads/main");
  for (const [rel, body] of Object.entries({
    "a.md": "one\n", "docs/old.md": "moved text\nsecond\n", "gone.md": "deleted text\n", "no-newline.md": "x\n",
    "picture.dat": Buffer.from([0, 1, 2, 0]), [ODD]: "odd one\n", [SECRET]: "old\n", "same.md": "same\n",
  })) stage(rel, body);
  commit("base");
  git("checkout", "-q", "-b", "feature");
  stage("a.md", "one\nread docs/new.md\n");
  git("mv", "docs/old.md", "docs/new.md");
  git("rm", "-q", "gone.md");
  stage("no-newline.md", "x\nlast line without newline");
  stage("picture.dat", Buffer.from([0, 9, 9, 0]));
  stage(SECRET, `${SECRET_BODY}\n`);
  commit("change");
  write(ODD, "odd two\n");
  write("untracked file.md", "untracked text\n");

  let runs = 0;
  // run(mode, arg, ...more) -> { rc, stderr, work, files }
  function run(mode, arg, ...more) {
    runs += 1;
    const work = path.join(tmp, `work-${runs}`);
    fs.mkdirSync(work);
    const r = spawnSync("bash", [fwd(RUNNER), fwd(ROOT), mode, fwd(work), fwd(repo), arg, ...more], {
      encoding: "utf8", timeout: 60000, env: { ...process.env, TEST_FIXTURE_GROUP: "review-groups-plan" },
    });
    assert.ok(r.status !== 90, `chunks.sh is not there: ${r.stderr}`);
    assert.ok(r.status !== null && r.status < 90, `fixture: run-chunks.sh ended with ${r.status}: ${r.stderr || r.error}`);
    const list = path.join(work, "chunks.json");
    const files = r.status === 0 ? JSON.parse(fs.readFileSync(list, "utf8")).files : null;
    return { rc: r.status, stderr: r.stderr, work, list, files };
  }
  const once = (fn) => { let got; return () => (got = got || fn()); };
  const ok = (got) => { assert.strictEqual(got.rc, 0, got.stderr); return got; };
  const full = once(() => ok(run("code", "main")));
  // A second round: the recorded version holds everything of full(), then one file is edited again.
  const delta = once(() => {
    full();
    git("add", "-A");
    const tree = git("write-tree");
    const head = git("rev-parse", "HEAD");
    write("a.md", "one\nread docs/new.md\nround two\n");
    return ok(run("code", "main", tree, head));
  });
  // The index of each test holds v2, while the worktree holds v3.
  const testTargets = once(() => {
    full(); // before these files exist
    const staged = (rel, body) => { stage(rel, body); return git("rev-parse", `:${rel}`); };
    const rows = [
      { path: "tests/new one.sh", base: "-", blob: staged("tests/new one.sh", "new v2\n") },
      { path: "tests/old.sh", base: staged("tests/old.sh", "keep\nold v1\n"), blob: staged("tests/old.sh", "keep\nold v2\n") },
    ];
    for (const row of rows) write(row.path, "worktree v3\n");
    const file = path.join(tmp, "targets.json");
    fs.writeFileSync(file, JSON.stringify(rows));
    return { rows, file };
  });
  const index = once(() => ok(run("test", fwd(testTargets().file))));
  const bodyOf = (got, rel) => {
    const row = got.files.find((f) => f.path === rel);
    assert.ok(row, `no chunk for ${rel}: ${got.files.map((f) => f.path)}`);
    return fs.readFileSync(row.chunk_file, "utf8");
  };
  return { repo, git, run, full, delta, index, testTargets, bodyOf };
}

module.exports = { ROOT, ODD, SECRET, SECRET_BODY, FULL, makeWorld, sha, countLines, fwd };

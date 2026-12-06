"use strict";
// Home-repo cache cases of tests/hooks/feat-user-prompt-submit-issue-title.js (#3026). No case markers.
// Assumed API: the chain record carries home {cwd, config, mtime_ms, size, repo}; config is
// <git common dir>/config found by fs only (a worktree's .git file -> gitdir: -> commondir). The hook
// reuses home while cwd, config path, mtimeMs and size all match, reads the origin again otherwise, reads
// it every prompt when no config is found, and takes input.__origin when the writer already read it.
// Real git repos; deps.spawnSync hands git to the real git so its calls can be counted.
const assert = require("node:assert");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const PS = require("../../lib/pm-state-fixture");
const { gitInit } = require("../../lib/harness");
const { sfx } = require("./name-cases");
const { seedPm } = require("./length-cases");

const norm = (p) => path.resolve(String(p)).replace(/\\/g, "/").toLowerCase();
const git = (args) => {
  const r = cp.spawnSync("git", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr || r.error}`);
  return r.stdout;
};

function homeCache(F) {
  const base = fs.mkdtempSync(path.join(path.dirname(F.neutral), "home-cache-"));
  let n = 0;
  // repo(origin) -> a fresh repo dir whose origin is `origin`.
  const repo = (origin) => {
    const dir = path.join(base, `repo-${++n}`);
    gitInit(dir);
    git(["-C", dir, "remote", "add", "origin", origin]);
    return dir;
  };
  // realGit() -> deps whose git calls run the real git; gitCalls() counts them.
  const realGit = () => {
    const d = F.deps();
    d.spawnSync = (cmd, args, opts) => {
      d.spawnCalls.push({ cmd, args, opts });
      return cmd === "git" ? cp.spawnSync(cmd, args, opts) : { status: 1, stdout: "", stderr: "stub" };
    };
    return d;
  };
  const pmSid = () => seedPm(F, PS.pm({ issues: [{ number: 123, repo: "o/r" }, { number: 7, repo: "a/b" }] }));
  const prompt = (sid, cwd, d, extra) => require(F.ENTRY).run(Object.assign(F.input(sid, "hello", cwd), extra || {}), d);
  const HOME_NAME = (sid) => `[PM] PM-infra: #123 a/b#7 Title123${sfx(sid)}`;

  test("HC1 the first prompt reads the origin and records home with the repo's config", () => {
    const dir = repo("https://github.com/o/r.git");
    const sid = pmSid();
    const d = realGit();
    assert.strictEqual(prompt(sid, dir, d), HOME_NAME(sid));
    assert.ok(F.spawned(d, "git").length >= 1, `the origin was never read: ${F.cmds(d)}`);
    const home = (F.readRecord(sid) || {}).home;
    assert.ok(home && typeof home === "object", `no home in the record: ${JSON.stringify(F.readRecord(sid))}`);
    assert.strictEqual(home.repo, "o/r");
    assert.strictEqual(norm(home.cwd), norm(dir));
    assert.strictEqual(norm(home.config), norm(path.join(dir, ".git", "config")));
    const st = fs.statSync(path.join(dir, ".git", "config"));
    assert.strictEqual(home.mtime_ms, st.mtimeMs);
    assert.strictEqual(home.size, st.size);
  });

  test("HC2 a later prompt in the same cwd with the config unchanged reads no origin", () => {
    const dir = repo("https://github.com/o/r.git");
    const sid = pmSid();
    assert.strictEqual(prompt(sid, dir, realGit()), HOME_NAME(sid));
    const d = realGit();
    prompt(sid, dir, d);
    assert.strictEqual(F.spawned(d, "git").length, 0, `the cache was not used: ${F.cmds(d)}`);
    assert.strictEqual(F.readRecord(sid).home.repo, "o/r");
  });

  test("HC3 changing the origin in the same cwd (config rewritten) changes home and the name", () => {
    const dir = repo("https://github.com/o/r.git");
    const sid = pmSid();
    assert.strictEqual(prompt(sid, dir, realGit()), HOME_NAME(sid));
    git(["-C", dir, "remote", "set-url", "origin", "git@github.com:a/b.git"]);
    const d = realGit();
    assert.strictEqual(prompt(sid, dir, d), `[PM] PM-infra: o/r#123 #7 Title123${sfx(sid)}`);
    assert.ok(F.spawned(d, "git").length >= 1, "the changed config did not make the hook read the origin again");
    assert.strictEqual(F.readRecord(sid).home.repo, "a/b");
  });

  test("HC4 a worktree's .git file leads to the common config, and the cache holds there", () => {
    const main = repo("https://github.com/o/r.git");
    git(["-C", main, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
    const wt = path.join(base, `wt-${++n}`);
    git(["-C", main, "worktree", "add", "-q", wt]);
    assert.ok(fs.statSync(path.join(wt, ".git")).isFile(), "the fixture worktree has no .git file");
    const sid = pmSid();
    assert.strictEqual(prompt(sid, wt, realGit()), HOME_NAME(sid));
    const home = F.readRecord(sid).home;
    assert.strictEqual(norm(home.config), norm(path.join(main, ".git", "config")));
    assert.strictEqual(norm(home.cwd), norm(wt));
    const d = realGit();
    prompt(sid, wt, d);
    assert.strictEqual(F.spawned(d, "git").length, 0, `the worktree cache was not used: ${F.cmds(d)}`);
    git(["-C", wt, "remote", "set-url", "origin", "git@github.com:a/b.git"]);
    assert.strictEqual(prompt(sid, wt, realGit()), `[PM] PM-infra: o/r#123 #7 Title123${sfx(sid)}`);
  });

  test("HC5 a cwd with no resolvable config reads the origin on every prompt", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "home-cache-nogit-"));
    try {
      const sid = pmSid();
      for (let i = 0; i < 2; i++) {
        const d = F.realPath("https://github.com/o/r.git");
        d.fetchTitle = F.deps().fetchTitle;
        const got = prompt(sid, dir, d);
        if (i === 0) assert.strictEqual(got, HOME_NAME(sid));
        assert.ok(F.spawned(d, "git").length >= 1, `prompt ${i + 1} did not read the origin: ${F.cmds(d)}`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("HC6 the writer's input.__origin updates home without a git read", () => {
    const dir = repo("https://github.com/o/r.git");
    const sid = pmSid();
    assert.strictEqual(prompt(sid, dir, realGit()), HOME_NAME(sid));
    const d = realGit();
    assert.strictEqual(prompt(sid, dir, d, { __origin: "https://github.com/a/b.git" }), `[PM] PM-infra: o/r#123 #7 Title123${sfx(sid)}`);
    assert.strictEqual(F.spawned(d, "git").length, 0, F.cmds(d));
    assert.strictEqual(F.readRecord(sid).home.repo, "a/b");
  });
}

module.exports = { homeCache };

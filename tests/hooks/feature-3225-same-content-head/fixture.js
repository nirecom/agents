"use strict";
// Git fixtures for #3225 same-content HEAD (detail decision 10): each builder makes a fresh repo with `main`
// and `origin/main` (refs/remotes/origin/main), hooks disabled and a repo-local identity, and returns
// {dir, old, head}: old is the SHA the PM OK / user row was recorded on, head the current HEAD.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const LIB = "hooks/lib/same-content-head.js";
// lib() -> the module under test; a missing one fails the calling case, not the whole file.
function lib() {
  let m;
  try { m = require(path.join(ROOT, LIB)); } catch (e) { throw new Error(`${LIB} could not be loaded (not implemented yet?): ${e.message}`); }
  if (typeof m.sameContentHead !== "function") throw new Error(`${LIB} does not export sameContentHead`);
  return m;
}
const SAME = ["sha-equal", "tree-equal", "rebased-clean"];
const NOT_SAME = ["tree-differs", "merge-conflict", "unreadable", "no-merge-base", "git-too-old", "merge-error", "timeout", "invalid-input"];

function g(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`fixture git ${args.join(" ")} failed: ${r.stderr || r.error}`);
  return String(r.stdout || "").trim();
}

function make(root) {
  let n = 0;
  const write = (dir, files) => {
    for (const [f, text] of Object.entries(files)) {
      const p = path.join(dir, f);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    }
  };
  // commit(dir, files, msg, amend) -> the new HEAD SHA.
  function commit(dir, files, msg, amend) {
    write(dir, files || {});
    g(dir, "add", "-A");
    g(dir, "commit", "-q", "--allow-empty", "-m", msg || "fixture", ...(amend ? ["--amend"] : []));
    return g(dir, "rev-parse", "HEAD");
  }
  // repo(tag) -> {dir, base}: main at `base` (a.txt, b.txt), origin/main = base, HEAD on branch feature.
  function repo(tag) {
    n += 1;
    const dir = path.join(root, `${tag}-${n}`);
    gitInit(dir);
    for (const [k, v] of [["user.name", "fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"],
      ["core.autocrlf", "false"], ["merge.ff", "true"], ["rebase.autoStash", "false"]]) g(dir, "config", k, v);
    g(dir, "symbolic-ref", "HEAD", "refs/heads/main");
    const base = commit(dir, { "a.txt": "a1\nshared\n", "b.txt": "b1\n" }, "base");
    g(dir, "update-ref", "refs/remotes/origin/main", base);
    g(dir, "checkout", "-q", "-b", "feature");
    return { dir, base };
  }
  const P1 = { "a.txt": "a2\nshared\n" };
  // mainMoves(dir, files) -> main gains one commit and origin/main follows it; HEAD returns to feature.
  function mainMoves(dir, files) {
    g(dir, "checkout", "-q", "main");
    const m = commit(dir, files || { "b.txt": "b2\n" }, "main moves");
    g(dir, "update-ref", "refs/remotes/origin/main", m);
    g(dir, "checkout", "-q", "feature");
    return m;
  }
  const B = {
    // sha-equal (B1 / T2): HEAD is the recorded SHA; origin/main moved on.
    same(r) { const old = commit(r.dir, P1, "p1"); mainMoves(r.dir); return { old, head: old }; },
    // PR #3248 type: a message-only amend.
    amend(r) { const old = commit(r.dir, P1, "p1"); return { old, head: commit(r.dir, {}, "p1 reworded", true) }; },
    // whitespace-only change of the PR content.
    whitespace(r) { const old = commit(r.dir, P1, "p1"); return { old, head: commit(r.dir, { "a.txt": "a2 \nshared\n" }, "p1", true) }; },
    // the same lines in another order.
    lineMove(r) { const old = commit(r.dir, P1, "p1"); return { old, head: commit(r.dir, { "a.txt": "shared\na2\n" }, "p1", true) }; },
    // T1: a commit added after the OK, target not moved.
    t1(r) { const old = commit(r.dir, P1, "p1"); return { old, head: commit(r.dir, { "c.txt": "c\n" }, "p2") }; },
    // R1: a clean rebase onto the moved main.
    r1(r) { const old = commit(r.dir, P1, "p1"); mainMoves(r.dir); g(r.dir, "rebase", "-q", "main"); return { old, head: g(r.dir, "rev-parse", "HEAD") }; },
    // R2: rebased and the PR content changed; the clean-rebase tree never exists in the repo (merge-tree must write it).
    r2(r) {
      const old = commit(r.dir, P1, "p1");
      mainMoves(r.dir);
      g(r.dir, "checkout", "-q", "-B", "feature", "main");
      return { old, head: commit(r.dir, { "a.txt": "a3\nshared\n" }, "p1 changed while rebasing") };
    },
    // R3: a rebase whose conflict was resolved by hand.
    r3(r) {
      const old = commit(r.dir, P1, "p1");
      mainMoves(r.dir, { "a.txt": "aM\nshared\n" });
      g(r.dir, "checkout", "-q", "-B", "feature", "main");
      return { old, head: commit(r.dir, { "a.txt": "a2+aM\nshared\n" }, "p1 resolved") };
    },
    // M1: main taken in by a merge commit, no conflict, no extra edit.
    m1(r) { const old = commit(r.dir, P1, "p1"); mainMoves(r.dir); g(r.dir, "merge", "-q", "--no-edit", "main"); return { old, head: g(r.dir, "rev-parse", "HEAD") }; },
    // M2: the merge commit plus an extra edit.
    m2(r) { const x = B.m1(r); return { old: x.old, head: commit(r.dir, { "c.txt": "extra\n" }, "extra") }; },
    // B2: rebased onto a non-protected branch (topic); origin/main did not move.
    b2(r) {
      const old = commit(r.dir, P1, "p1");
      g(r.dir, "checkout", "-q", "-b", "topic", "main");
      commit(r.dir, { "c.txt": "topic\n" }, "topic");
      g(r.dir, "checkout", "-q", "-B", "feature", "topic");
      g(r.dir, "cherry-pick", old);
      return { old, head: g(r.dir, "rev-parse", "HEAD") };
    },
    // B3: base changed to another protected branch (master) and rebased onto it.
    b3(r) {
      const old = commit(r.dir, P1, "p1");
      g(r.dir, "checkout", "-q", "-b", "master", "main");
      commit(r.dir, { "d.txt": "master\n" }, "master");
      g(r.dir, "checkout", "-q", "-B", "feature", "master");
      g(r.dir, "cherry-pick", old);
      return { old, head: g(r.dir, "rev-parse", "HEAD") };
    },
    // L1: origin/main absent; rebased onto a local main carrying an unpushed commit.
    l1(r) {
      const old = commit(r.dir, P1, "p1");
      g(r.dir, "update-ref", "-d", "refs/remotes/origin/main");
      g(r.dir, "checkout", "-q", "main");
      commit(r.dir, { "b.txt": "bL\n" }, "unpushed");
      g(r.dir, "checkout", "-q", "feature");
      g(r.dir, "rebase", "-q", "main");
      return { old, head: g(r.dir, "rev-parse", "HEAD") };
    },
    // L2: origin/main present; rebased onto a local main carrying an unpushed commit.
    l2(r) {
      const old = commit(r.dir, P1, "p1");
      g(r.dir, "checkout", "-q", "main");
      commit(r.dir, { "b.txt": "bL\n" }, "unpushed");
      g(r.dir, "checkout", "-q", "feature");
      g(r.dir, "rebase", "-q", "main");
      return { old, head: g(r.dir, "rev-parse", "HEAD") };
    },
    // L3: R1, then local main lags back at base; only origin/main matches the rebase.
    l3(r) { const x = B.r1(r); g(r.dir, "update-ref", "refs/heads/main", r.base); return x; },
    // G1: the recorded SHA is not in the repo (gc'd, another clone).
    g1(r) { return { old: "a".repeat(40), head: commit(r.dir, P1, "p1") }; },
    // G2: the recorded SHA is readable but shares no history with the target ref.
    g2(r) {
      const head = commit(r.dir, P1, "p1");
      g(r.dir, "checkout", "-q", "--orphan", "orphan");
      const old = commit(r.dir, { "z.txt": "z\n" }, "orphan");
      g(r.dir, "checkout", "-q", "-f", "feature");
      return { old, head };
    },
  };
  // build(kind) -> {dir, old, head} of a fresh repo.
  function build(kind) {
    const r = repo(kind);
    return Object.assign({ dir: r.dir, base: r.base }, B[kind](r));
  }
  return { repo, commit, build, g };
}

module.exports = { ROOT, LIB, lib, SAME, NOT_SAME, g, make };

"use strict";
// bin/lib/audit-test-debt/judge-long.js — the long verdicts of the test debt audit (#2488): a test
// file under tests/ (sh, js, py, ps1 — .Tests.ps1 included, _archive excluded) over the code HARD line
// limit of hooks/lib/size-limits.js. The range runs from the newest commit where the file was still
// within HARD (or its creation commit, when it was over from the start) to HEAD; a history walk
// longer than maxWalk commits answers "baseline".
const { LIMITS, countLines } = require("../../../hooks/lib/size-limits");

const MAX_WALK = 500;
const EXT_RE = /\.(sh|js|py|ps1)$/;
const short = (sha) => String(sha).slice(0, 12);

const isTarget = (p) => p.startsWith("tests/") && EXT_RE.test(p) && !p.split("/").includes("_archive");

function linesAt(git, cwd, rev, p) {
  const r = git(["show", `${rev}:${p}`], { cwd });
  return r.status === 0 ? countLines(r.stdout) : null;
}

// rangeOf(git, cwd, p, head, hard, maxWalk) — "<from12>..<head12>" or "baseline".
function rangeOf(git, cwd, p, head, hard, maxWalk) {
  const r = git(["log", "--follow", "--format=%x01%H", "--name-only", "-n", String(maxWalk + 1), "HEAD", "--", p], { cwd });
  if (r.status !== 0) return "baseline";
  const walk = r.stdout.split("\x01").slice(1).map((chunk) => {
    const [sha, ...names] = chunk.split(/\r?\n/).filter((l) => l !== "");
    return { sha, name: names[0] || p };
  });
  for (let i = 0; i < walk.length && i < maxWalk; i++) {
    const n = linesAt(git, cwd, walk[i].sha, walk[i].name);
    if (n !== null && n <= hard) return `${short(walk[i].sha)}..${short(head)}`;
  }
  if (walk.length === 0 || walk.length > maxWalk) return "baseline";
  return `${short(walk[walk.length - 1].sha)}..${short(head)}`;
}

// judgeLong({repoDir, node, git, maxWalk = MAX_WALK}) -> {entries}: this node's long set at HEAD.
function judgeLong({ repoDir, node, git, maxWalk = MAX_WALK }) {
  const hard = LIMITS.code.hard;
  const headR = git(["rev-parse", "HEAD"], { cwd: repoDir });
  const files = git(["ls-tree", "-r", "--name-only", "HEAD", "--", "tests"], { cwd: repoDir });
  if (headR.status !== 0 || files.status !== 0) throw new Error("audit-test-debt: cannot list the checkout's tests");
  const head = headR.stdout.trim();
  const entries = [];
  for (const p of files.stdout.split(/\r?\n/).filter(isTarget)) {
    const n = linesAt(git, repoDir, "HEAD", p);
    if (n === null || n <= hard) continue;
    entries.push({ kind: "long", node, path: p, case: "(file)", state: "pinned",
      range: rangeOf(git, repoDir, p, head, hard, maxWalk), prs: "-", group: "-", flaky: "0", value: String(n) });
  }
  return { entries };
}

module.exports = { judgeLong, MAX_WALK, isTarget };

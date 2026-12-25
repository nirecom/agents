"use strict";
// bin/lib/review-baseline/served.js — settles which listed test-review targets were really read (#2929 Step 19-7).
// A target of must_read counts as reviewed only when the version sent is still the one on disk, the MCP server
// returned exactly those bytes, and the reviewer did not declare it UNREVIEWED. Everything else is Dropped.
// readLog null (the Claude fallback, which reads without the server) leaves the other two conditions.
const crypto = require("crypto");
const fs = require("fs");
const { BaselineError, openRepo, withTempIndex, run } = require("./git");
const { READ_HINT, WRITE_HINT } = require("./store");
const { resolveRoot, statTarget, readTarget } = require("../mcp-fs-server/access");

const zList = (text) => text.split("\0").filter(Boolean);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function git(cwd, args) {
  const r = run(args, { cwd });
  if (r.status !== 0) throw new BaselineError("read", `review-baseline: git ${args[0]} failed (${r.err.trim()}); ${READ_HINT}`);
  return r.out;
}

// servedHashes(file) -> Map(path -> Set(sha256)). A record that is absent or torn proves nothing: it throws.
function servedHashes(file) {
  const fail = (why) => new BaselineError("write", `review-baseline: the read record ${file} cannot be used (${why}); ${WRITE_HINT}`);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { throw fail(e.message); }
  const served = new Map();
  for (const line of text.split("\n").filter((l) => l.trim() !== "")) {
    let rec;
    try { rec = JSON.parse(line); } catch (e) { throw fail(e.message); }
    if (!rec || typeof rec.path !== "string" || !["served", "unserved"].includes(rec.kind)) throw fail("a line has another form");
    if (rec.kind !== "served") continue;
    if (typeof rec.sha256 !== "string") throw fail("a served line has no sha256");
    if (!served.has(rec.path)) served.set(rec.path, new Set());
    served.get(rec.path).add(rec.sha256);
  }
  return served;
}

// declaredUnread(answer) — the paths of the "UNREVIEWED: <path>" lines, which start at the line head.
function declaredUnread(answer) {
  return Array.from(String(answer || "").matchAll(/^UNREVIEWED: (.+?)[ \t]*\r?$/gm), (m) => m[1]);
}

function unreadTargets({ cwd, sent, readLog, declared }) {
  const served = readLog === null ? null : servedHashes(readLog);
  const edited = new Set(zList(git(cwd, ["diff", "--name-only", "-z"])));
  const index = new Map();
  for (const rec of zList(git(cwd, ["ls-files", "-s", "-z"]))) {
    const m = rec.match(/^\d+ ([0-9a-f]+) \d\t(.*)$/s);
    if (m) index.set(m[2], m[1]);
  }
  const root = resolveRoot(cwd);
  const wasRead = (p) => {
    if (declared.has(p) || edited.has(p) || index.get(p) !== sent.entries[p]) return false;
    const target = statTarget(root, p);
    const file = target.status === "ok" ? readTarget(target) : target;
    if (file.status !== "ok") return false;
    return served === null || Boolean(served.get(file.rel) && served.get(file.rel).has(sha256(file.bytes)));
  };
  return sent.must_read.filter((p) => !wasRead(p));
}

// treeWithout(cwd, tree, paths) — tree minus paths: a path left in it would count as reviewed.
function treeWithout(cwd, tree, paths) {
  const repo = openRepo(cwd);
  return withTempIndex((env) => {
    const step = (args, input) => {
      const r = repo.git(args, { env, input });
      if (r.status !== 0) throw new BaselineError("write", `review-baseline: ${args[0]} failed (${r.err.trim()}); ${WRITE_HINT}`);
      return r.out.trim();
    };
    step(["read-tree", tree]);
    step(["update-index", "-z", "--index-info"], paths.map((p) => `0 ${"0".repeat(40)}\t${p}\0`).join(""));
    return step(["write-tree"]);
  });
}

// reconcileServed({cwd, sent, readLog, answer}) -> a copy of the sent record with the unread targets and every
// sent path declared UNREVIEWED (a delta's shown diff included) added to dropped, and every dropped path taken
// out of base_tree. Throws BaselineError.
function reconcileServed({ cwd, sent, readLog, answer }) {
  const mustRead = sent.must_read || [];
  const declared = new Set(declaredUnread(answer));
  const isSent = (p) => Object.prototype.hasOwnProperty.call(sent.entries, p);
  const known = new Set(mustRead.concat(sent.dropped));
  for (const p of declared) {
    if (!known.has(p) && !isSent(p)) process.stderr.write(`review-baseline: UNREVIEWED names a path this round did not list: ${p}\n`);
  }
  const unread = (mustRead.length ? unreadTargets({ cwd, sent, readLog, declared }) : []).concat([...declared].filter(isSent));
  const dropped = Array.from(new Set(sent.dropped.concat(unread)));
  const cut = Boolean(sent.base_tree) && dropped.length > 0;
  return { ...sent, dropped, base_tree: cut ? treeWithout(cwd, sent.base_tree, dropped) : sent.base_tree };
}

module.exports = { reconcileServed };

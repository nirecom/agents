"use strict";
// #3170 S1-2 — the per-path value of the code side of the input version. A regular file is keyed by
// its git blob id (clean filter and `text` attribute applied), so only a line-ending difference that
// commits to the same bytes folds. Gitlinks, directories, symlinks, deletions and unreadable paths
// keep their #2256 markers and never reach `git hash-object`. null when git fails: callers fail closed.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("../limited-child-process");
const { computeWorkingTreeDiff } = require("../branch-diff");
const { KEY_VERSION_PREFIX } = require("./artifact-key");

function gitlinkShaMap(rawRecords) {
  const map = new Map();
  for (const rec of rawRecords || []) {
    if (rec.dstMode === "160000" && rec.paths.length > 0) {
      map.set(rec.paths[rec.paths.length - 1], rec.dstSha || "");
    }
  }
  return map;
}

function submoduleHead(absPath, fallback) {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: absPath, encoding: "utf8" });
  if (r.status === 0 && r.stdout && r.stdout.trim()) return r.stdout.trim();
  return fallback || "";
}

const errCode = (err) => String((err && err.code) || "EUNKNOWN");

// classify(cwd, rel, gitlinks) -> [kind, value] for every kind but a readable regular file ("blob", null).
function classify(cwd, rel, gitlinks) {
  const abs = path.join(cwd, rel);
  if (gitlinks.has(rel)) return ["gitlink", submoduleHead(abs, gitlinks.get(rel))];
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch (err) {
    return err && err.code === "ENOENT" ? ["deleted", ""] : ["unreadable", errCode(err)];
  }
  try {
    if (st.isSymbolicLink()) return ["symlink", fs.readlinkSync(abs)];
    if (st.isDirectory()) return ["gitlink", submoduleHead(abs, "")];
    fs.closeSync(fs.openSync(abs, "r"));
    return ["blob", null];
  } catch (err) {
    return ["unreadable", errCode(err)];
  }
}

// `--stdin-paths` reads one path per line, strips a trailing CR and C-unquotes a leading `"`.
const needsOwnCall = (rel) => /[\n\r]/.test(rel) || rel.startsWith("\"");

function blobIdsInBatch(cwd, rels) {
  if (rels.length === 0) return [];
  const r = spawnSync("git", ["hash-object", "--stdin-paths"], { cwd, encoding: "utf8", input: rels.map((p) => `${p}\n`).join("") });
  if (r.status !== 0 || typeof r.stdout !== "string") return null;
  const ids = r.stdout.split("\n").filter(Boolean);
  return ids.length === rels.length ? ids : null;
}

function blobIdAlone(cwd, rel) {
  const r = spawnSync("git", ["hash-object", `--path=${rel}`, "--", rel], { cwd, encoding: "utf8" });
  if (r.status !== 0 || typeof r.stdout !== "string") return null;
  const ids = r.stdout.split("\n").filter(Boolean);
  return ids.length === 1 ? ids[0] : null;
}

// pathValues(diff) -> [[rel, kind, value], ...] in changedFiles order, or null when git fails.
function pathValues(diff) {
  const gitlinks = gitlinkShaMap(diff.rawRecords);
  const rows = diff.changedFiles.map((rel) => [rel, ...classify(diff.cwd, rel, gitlinks)]);
  const blobs = rows.filter((row) => row[1] === "blob");
  const batch = blobs.filter((row) => !needsOwnCall(row[0]));
  const ids = blobIdsInBatch(diff.cwd, batch.map((row) => row[0]));
  if (ids === null) return null;
  batch.forEach((row, i) => { row[2] = ids[i]; });
  for (const row of blobs.filter((b) => needsOwnCall(b[0]))) {
    row[2] = blobIdAlone(diff.cwd, row[0]);
    if (row[2] === null) return null;
  }
  return rows;
}

// Full-content fingerprint of a working tree. null when the code side cannot be
// resolved at all (no git, not a repo, no merge base, a failed hash-object) — callers fail closed.
function computeInputVersion(cwd) {
  try {
    const diff = computeWorkingTreeDiff(cwd);
    if (!diff) return null;
    const rows = pathValues(diff);
    if (!rows) return null;
    const hash = crypto.createHash("sha256");
    const put = (s) => { hash.update(s); hash.update("\0"); };
    put(diff.mergeBase);
    for (const rec of diff.rawRecords) put(rec.raw);
    for (const row of rows) row.forEach(put);
    return KEY_VERSION_PREFIX + hash.digest("hex");
  } catch (_) {
    return null;
  }
}

module.exports = { computeInputVersion };

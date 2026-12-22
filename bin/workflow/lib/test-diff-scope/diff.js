"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function git(repo, args, input) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", input, maxBuffer: 1 << 28, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

const zsplit = (out) => out.split("\0").filter(Boolean);

function repoState(repo, base) {
  const changed = git(repo, ["diff", "--name-only", "--no-renames", "-z", base, "--"]);
  const untracked = git(repo, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const tree = git(repo, ["ls-tree", "-r", "--name-only", "-z", base]);
  if (changed === null || untracked === null || tree === null) {
    return { ok: false, diffSet: null, baseFiles: new Set(), baseDirs: new Set() };
  }
  const baseFiles = new Set(zsplit(tree));
  const baseDirs = new Set();
  for (const f of baseFiles) {
    for (let at = f.indexOf("/"); at >= 0; at = f.indexOf("/", at + 1)) baseDirs.add(f.slice(0, at));
  }
  return { ok: true, diffSet: new Set(zsplit(changed).concat(zsplit(untracked))), baseFiles, baseDirs };
}

function isWorktreeFile(repo, rel) {
  try {
    return fs.statSync(path.join(repo, rel)).isFile();
  } catch {
    return false;
  }
}

function digest(repo, rels) {
  if (!rels) return "error";
  const sorted = [...new Set(rels)].sort();
  const present = sorted.filter((r) => isWorktreeFile(repo, r));
  const out = present.length === 0 ? "" : git(repo, ["hash-object", "--stdin-paths"], present.join("\n") + "\n");
  if (out === null) return "error";
  const hashes = out.split(/\r?\n/).filter(Boolean);
  if (hashes.length !== present.length) return "error";
  const byPath = new Map(present.map((r, i) => [r, hashes[i]]));
  const body = sorted.map((r) => `${r}\t${byPath.get(r) || "deleted"}\n`).join("");
  return crypto.createHash("sha256").update(body).digest("hex");
}

module.exports = { repoState, digest, isWorktreeFile };

"use strict";
// The Tests: tokens a new Pattern A fragment tests/<dir>/<stem>/<x> inherits (#2685 S4): the HEAD
// header of its dispatcher tests/<dir>/<stem>.<ext>. Dispatchers in the fragment's own registry
// language win; with none of them, a lone dispatcher of another language still counts, but several
// such dispatchers give nothing, so a same-stem sibling of another language cannot hide a mismatch.
// Header level only; [] when the path is no fragment, HEAD has no dispatcher, or git cannot answer.

const { spawnSync } = require("child_process");
const R = require("../registry");
const S = require("../source");
const { headerTokens } = require("./exception");
const { toWindowsPath } = require("../../branch-diff");

const git = (root, args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024 * 1024 });

function headDispatchers(dir, parent, stem) {
  const ls = git(dir, ["ls-tree", "-z", "HEAD", "--", `${parent}/`]);
  if (ls.error || ls.status !== 0) return [];
  const found = [];
  for (const entry of ls.stdout.split("\0")) {
    const tab = entry.indexOf("\t");
    const name = tab < 0 ? "" : entry.slice(tab + 1);
    const base = name.slice(parent.length + 1);
    if (!entry.slice(0, tab).includes(" blob ") || !base.startsWith(`${stem}.`)) continue;
    const m = R.match(name);
    if (m) found.push({ name, lang: m.id });
  }
  return found;
}

function dispatcherTokens(rel, root) {
  const parts = String(rel).split("/");
  if (parts[0] !== "tests" || parts.length < 4) return [];
  const parent = parts.slice(0, -2).join("/");
  const stem = parts[parts.length - 2];
  const dir = toWindowsPath(String(root || "."));
  const all = headDispatchers(dir, parent, stem);
  const own = R.match(String(rel));
  const same = own ? all.filter((d) => d.lang === own.id) : [];
  const chosen = same.length > 0 ? same : all.length === 1 ? all : [];
  const out = [];
  for (const { name } of chosen) {
    const blob = git(dir, ["show", `HEAD:${name}`]);
    if (blob.error || blob.status !== 0) continue;
    out.push(...headerTokens(S.mem(name, blob.stdout), name, "tests"));
  }
  return out;
}

module.exports = { dispatcherTokens };

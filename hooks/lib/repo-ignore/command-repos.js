"use strict";
// The directories a Bash command's git segments act on (#3166): the hook CWD plus each git
// segment's -C chain and --work-tree. A segment with --git-dir, or a -C value that only the shell
// could expand, adds nothing. Never throws.

const path = require("path");

const { parse } = require("../command-ir");
const { resolveGitArgvForSegment } = require("../bash-write-patterns/git-write-ir");
const { extractGitScopeFlagsFromArgv } = require("../parse-git-args");
const { toWindowsPath } = require("../branch-diff");
const { foldsCase } = require("../path-real-fold");

const UNRESOLVABLE = /[$`]|^~/;
const native = (p) => toWindowsPath(p) || p;

function dirOfSegment(seg, cwd) {
  const argv = resolveGitArgvForSegment(seg);
  if (!Array.isArray(argv)) return null;
  const flags = extractGitScopeFlagsFromArgv(argv);
  if (flags.gitDir) return null;
  let cur = cwd;
  for (const v of flags.cList || []) {
    if (typeof v !== "string" || v === "") continue;
    if (UNRESOLVABLE.test(v)) return null;
    cur = path.resolve(cur, native(v));
  }
  if (typeof flags.workTree === "string" && flags.workTree !== "") {
    if (UNRESOLVABLE.test(flags.workTree)) return null;
    return path.resolve(cur, native(flags.workTree));
  }
  return flags.sawScopeFlag ? cur : null;
}

function reposOfCommand(command, cwd) {
  const base = path.resolve(native(typeof cwd === "string" && cwd !== "" ? cwd : process.cwd()));
  const out = [base];
  try {
    const ir = parse(String(command || ""));
    for (const seg of (ir && ir.segments) || []) {
      try {
        const d = dirOfSegment(seg, base);
        if (d !== null) out.push(d);
      } catch (_e) { /* this segment adds nothing */ }
    }
  } catch (_e) { /* unparseable: the CWD alone */ }
  const seen = new Set();
  return out.filter((d) => {
    const slashed = d.replace(/\\/g, "/");
    const key = foldsCase() ? slashed.toLowerCase() : slashed;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = { reposOfCommand };

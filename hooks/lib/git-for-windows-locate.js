"use strict";
// hooks/lib/git-for-windows-locate.js — the Git for Windows install roots, found from the Windows side, for
// cygpath-locate.js (#2221) and the cron jobs bash resolver (#2488). A scheduler's PATH may put System32 (WSL bash) first,
// so a root is never inferred from a bare `bash` on PATH. Every probe takes env and existsSync injected.

const fs = require("fs");
const path = require("path");

const w = path.win32;

function pathElements(env) {
  const raw = env.PATH !== undefined ? env.PATH : (env.Path !== undefined ? env.Path : "");
  return String(raw || "").split(";").map((s) => s.trim().replace(/^"(.*)"$/, "$1")).filter((s) => s !== "");
}

const exists = (existsSync, p) => { try { return Boolean(existsSync(p)); } catch (_) { return false; } };

// gitForWindowsRoots({env, existsSync}) -> [{source, root}] in order: the root of CLAUDE_CODE_GIT_BASH_PATH
// (its bin\bash.exe or usr\bin\bash.exe), each <root>\cmd on PATH holding git.exe, then %ProgramFiles%\Git.
// Only the PATH roots are probed; a caller checks the file it needs under each root.
function gitForWindowsRoots({ env = process.env, existsSync = fs.existsSync } = {}) {
  const roots = [];
  const gb = env.CLAUDE_CODE_GIT_BASH_PATH;
  if (gb) {
    const d = w.dirname(String(gb));
    if (/[\\/]usr[\\/]bin$/i.test(d)) roots.push({ source: "override", root: w.dirname(w.dirname(d)) });
    else if (/[\\/]bin$/i.test(d)) roots.push({ source: "override", root: w.dirname(d) });
  }
  for (const e of pathElements(env)) {
    if (!/[\\/]cmd[\\/]?$/i.test(e) || !exists(existsSync, w.join(e, "git.exe"))) continue;
    roots.push({ source: "path-git", root: w.dirname(e.replace(/[\\/]+$/, "")) });
  }
  if (env.ProgramFiles) roots.push({ source: "program-files", root: w.join(String(env.ProgramFiles), "Git") });
  return roots;
}

// resolveGitBash({env, platform, existsSync}) — the first <root>\bin\bash.exe that exists, or null (also off win32).
function resolveGitBash({ env = process.env, platform = process.platform, existsSync = fs.existsSync } = {}) {
  if (platform !== "win32") return null;
  for (const { root } of gitForWindowsRoots({ env, existsSync })) {
    const bash = w.join(root, "bin", "bash.exe");
    if (exists(existsSync, bash)) return bash;
  }
  return null;
}

module.exports = { gitForWindowsRoots, resolveGitBash, pathElements };

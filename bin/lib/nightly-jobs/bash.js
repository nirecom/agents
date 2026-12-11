"use strict";
// bin/lib/nightly-jobs/bash.js — the bash the nightly task hands its jobs (#2488), resolved at install time
// by `bin/nightly-jobs --resolve-bash`. Order: NIGHTLY_JOBS_BASH, then Git Bash on win32 (never the PATH's
// bash, which a scheduler may resolve to System32's WSL bash), else bash on PATH. The pick must pass probeBash.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { resolveGitBash } = require("../../../hooks/lib/git-for-windows-locate");
const { BASH_WAY_OUT, probeBash } = require("../bash-path");

function bashOnPath(env, existsSync) {
  const raw = env.PATH !== undefined ? env.PATH : env.Path;
  for (const dir of String(raw || "").split(path.posix.delimiter).filter(Boolean)) {
    const p = path.posix.join(dir, "bash");
    if (existsSync(p)) return p;
  }
  return null;
}

function pick({ env, platform, existsSync }) {
  const own = env.NIGHTLY_JOBS_BASH;
  if (own) {
    const abs = (platform === "win32" ? path.win32 : path.posix).isAbsolute(own);
    if (!abs || !existsSync(own)) return { path: null, why: `NIGHTLY_JOBS_BASH (${own}) is not an existing absolute path` };
    return { path: own };
  }
  if (platform === "win32") {
    const gb = resolveGitBash({ env, platform, existsSync });
    return gb ? { path: gb } : { path: null, why: "no Git for Windows bin\\bash.exe was found" };
  }
  const p = bashOnPath(env, existsSync);
  return p ? { path: p } : { path: null, why: "no bash on PATH" };
}

// resolveNightlyBash({env, platform, spawn, existsSync}) -> {ok, path, reason}; reason names both ways out.
function resolveNightlyBash({ env = process.env, platform = process.platform, spawn = spawnSync, existsSync = fs.existsSync } = {}) {
  const got = pick({ env, platform, existsSync });
  const fail = (why) => ({ ok: false, path: null, reason: `nightly-jobs: ${why}; ${BASH_WAY_OUT}.` });
  if (!got.path) return fail(got.why);
  const probe = probeBash(got.path, { platform, spawn });
  return probe.ok ? { ok: true, path: got.path, reason: "" } : fail(probe.reason);
}

module.exports = { resolveNightlyBash };

"use strict";
// bin/lib/bash-path.js — the bash the cron jobs start (#2488). A scheduler's PATH may put a bash that is not
// the one tests expect first (System32's WSL bash on Windows), so the installer resolves one bash and the
// runner hands it to each job as AGENTS_BASH_PATH. Without it (an interactive session) the bare "bash" on PATH
// is used as before. Lives in bin/lib, not hooks/lib: the run-tests baseline copies bin/lib alone.
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const BASH_PATH_ENV = "AGENTS_BASH_PATH";
const BASH_WAY_OUT = "set CRON_JOBS_BASH to the absolute path of a Git Bash (MSYS) bash and re-run the installer, "
  + "or set RUN_QCD_KPI=off and RUN_AUDIT_TEST_DEBT=off to stop the cron jobs";

// bashPath(env) — AGENTS_BASH_PATH when it is a non-empty absolute path, else "bash".
function bashPath(env = process.env) {
  const v = env[BASH_PATH_ENV];
  return typeof v === "string" && v !== "" && path.isAbsolute(v) ? v : "bash";
}

// probeBash(bash, {platform, spawn}) -> {ok, reason}: `<bash> -c "uname -s"` must exit 0, and on win32 say
// MINGW / MSYS / CYGWIN, so a WSL bash (uname: Linux) is refused even when it is named explicitly.
function probeBash(bash, { platform = process.platform, spawn = spawnSync } = {}) {
  const r = spawn(bash, ["-c", "uname -s"], { encoding: "utf8", timeout: 30000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  if (!r || r.error || r.status !== 0) {
    const why = r && r.error ? r.error.code || r.error.message : `exit ${r ? r.status : "?"}`;
    return { ok: false, reason: `bash ${bash} did not run \`uname -s\` (${why})` };
  }
  const uname = String(r.stdout || "").trim();
  if (platform === "win32" && !/^(MINGW|MSYS|CYGWIN)/i.test(uname)) {
    return { ok: false, reason: `bash ${bash} is not a Git Bash (uname -s: ${uname || "empty"})` };
  }
  return { ok: true, reason: "" };
}

module.exports = { BASH_PATH_ENV, BASH_WAY_OUT, bashPath, probeBash };

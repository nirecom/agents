"use strict";
// bin/lib/audit-test-debt/preflight.js — checks a run makes before it fetches anything (#2488): the bash
// AGENTS_BASH_PATH names runs, the wrapped git reads the HTTPS URL origin-access expects, and origin answers.
// Each failure names its ways out, so a scheduler-started run leaves an actionable log instead of a hang.
const { BASH_PATH_ENV, BASH_WAY_OUT, bashPath, probeBash } = require("../bash-path");

const LS_REMOTE_TIMEOUT_MS = 60000;
const OFF = "or set AUDIT_TEST_DEBT_FORGE_HTTPS=off to reach origin as it is configured";
const LOGIN = { github: "gh auth login", gitlab: "glab auth login" };

function urlMismatch(git, access, cwd) {
  // --push --all: every push URL must be the expected one, so a push reaches exactly one destination.
  for (const args of [["remote", "get-url", "origin"], ["remote", "get-url", "--push", "--all", "origin"]]) {
    const r = git(args, { cwd });
    const urls = r.status === 0 ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
    if (urls.length !== 1 || urls[0] !== access.expectedUrl) {
      return { which: args.includes("--push") ? "push" : "fetch", got: urls.join(", ") };
    }
  }
  return null;
}

function unreachableLines(access, r) {
  const detail = String(r.stderr || "").trim().split(/\r?\n/).pop() || `exit ${r.status}`;
  const lines = [`audit-test-debt: origin did not answer git ls-remote (${detail})`];
  if (access && access.mode === "forge-https") {
    const login = LOGIN[access.forge] || "the forge CLI's login";
    lines.push(`  origin is read over HTTPS with the ${access.forge} CLI's credentials: run \`${login}\` as this user,`);
    lines.push(`  ${OFF}`);
  } else {
    lines.push(`  origin is used as configured (${(access && access.reason) || "as-is"}); its SSH auth is the ssh-agent pass-through,`);
    lines.push("  which a scheduler-started run does not have: start ssh-agent for it or give origin an HTTPS URL");
  }
  lines.push(`  if the bash or node changed, re-run the installer (NIGHTLY_JOBS_BASH / NIGHTLY_JOBS_NODE pick them)`);
  return lines;
}

// preflight({git, access, env, spawn, platform, cwd}) -> {ok, lines}; git is the origin-access-wrapped git, env the
// audit's launch env (required): the bash checked is the one child-env.js starts.
function preflight({ git, access, env, spawn, platform = process.platform, cwd }) {
  if (typeof env[BASH_PATH_ENV] === "string" && env[BASH_PATH_ENV] !== "") {
    const p = probeBash(bashPath(env), { platform, spawn });
    if (!p.ok) return { ok: false, lines: [`audit-test-debt: ${p.reason}`, `  ${BASH_WAY_OUT}`] };
  }
  if (access && access.mode === "forge-https") {
    const bad = urlMismatch(git, access, cwd);
    if (bad) {
      return { ok: false, lines: [
        `audit-test-debt: the ${bad.which} URL of origin is ${bad.got || "(none)"}, not ${access.expectedUrl}`,
        "  a git config insteadOf rule keyed by the same URL wins over the audit's HTTPS rewrite: remove that rule,",
        `  ${OFF}`,
      ] };
    }
  }
  const r = git(["ls-remote", "-q", "origin", "HEAD"], { cwd, timeout: LS_REMOTE_TIMEOUT_MS });
  if (r.status !== 0) return { ok: false, lines: unreachableLines(access, r) };
  return { ok: true, lines: [] };
}

module.exports = { preflight, LS_REMOTE_TIMEOUT_MS };

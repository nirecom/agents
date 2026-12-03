"use strict";
// GitHub pull request creation and the open-PR lookup of codehostGithub (#2488; the test debt audit
// opens its ledger-update PR through these). gh runs in repoDir without a shell, each value one argv
// element. Both answer {number, url} or null and never throw; opts = {timeoutMs, spawnSync}.

const PR_URL_RE = /\/pull\/(\d+)\s*$/;

function timeoutOf(opts) {
  const t = opts && Number(opts.timeoutMs);
  return Number.isFinite(t) && t > 0 ? t : 30000;
}

function gh(repoDir, args, opts) {
  const spawnSync = (opts && opts.spawnSync) || require("../limited-child-process").spawnSync;
  const r = spawnSync("gh", args, { cwd: repoDir, encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true });
  return r && !r.error && r.status === 0 ? String(r.stdout || "") : null;
}

const validPr = (number, url) => (Number.isInteger(number) && number > 0 && typeof url === "string" && url !== ""
  ? { number, url } : null);

// createPullRequest(repoDir, {branch, base, title, body}, opts) — `gh pr create`; gh prints the PR URL.
function createPullRequest(repoDir, req, opts) {
  try {
    const { branch, base, title, body } = req || {};
    if (![branch, base, title].every((v) => typeof v === "string" && v !== "")) return null;
    const out = gh(repoDir, ["pr", "create", "--head", branch, "--base", base, "--title", title,
      "--body", typeof body === "string" ? body : ""], opts);
    if (out === null) return null;
    const url = out.trim().split(/\r?\n/).pop() || "";
    const m = PR_URL_RE.exec(url);
    return m ? validPr(Number(m[1]), url.trim()) : null;
  } catch {
    return null;
  }
}

// openPullRequestForBranch(repoDir, branch, opts) — the first open PR whose head is branch.
function openPullRequestForBranch(repoDir, branch, opts) {
  try {
    if (typeof branch !== "string" || branch === "") return null;
    const out = gh(repoDir, ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"], opts);
    if (out === null) return null;
    const list = JSON.parse(out.trim() || "[]");
    if (!Array.isArray(list) || list.length === 0 || !list[0]) return null;
    return validPr(list[0].number, list[0].url);
  } catch {
    return null;
  }
}

module.exports = { createPullRequest, openPullRequestForBranch };

"use strict";
// bin/lib/audit-test-debt/attribution.js — which change brought a test debt in (#2488). A ledger
// range "<from12>..<to12>" names the commits between the last good audit and this one; prs lists the
// pull/merge requests of its first-parent commits (GitHub "(#N)" in the subject, GitLab "See merge
// request <path>!N" in the body). A range without one falls back to a short SHA; baseline answers "-".

const SHORT = 12;
const short = (sha) => String(sha).slice(0, SHORT);
const SUBJECT_PR_RE = /\(#(\d+)\)/g;
const BODY_MR_RE = /^See merge request \S*!(\d+)\s*$/gm;

// prsForRange(range, {git, cwd}) -> "#N,!N" | "<short sha>" | "-".
function prsForRange(range, { git, cwd }) {
  const m = /^([0-9a-f]{4,40})\.\.([0-9a-f]{4,40})$/.exec(String(range || ""));
  if (!m) return "-";
  const r = git(["log", "--first-parent", "--format=%H%x00%B%x01", `${m[1]}..${m[2]}`, "--"], { cwd });
  if (r.status !== 0) return "-";
  const commits = r.stdout.split("\x01").map((c) => c.replace(/^\s+/, "")).filter((c) => c.includes("\0"));
  if (commits.length === 0) return "-";
  const refs = [];
  for (const c of commits) {
    const msg = c.split("\0")[1] || "";
    for (const x of msg.split(/\r?\n/)[0].matchAll(SUBJECT_PR_RE)) refs.push(`#${x[1]}`);
    for (const x of msg.matchAll(BODY_MR_RE)) refs.push(`!${x[1]}`);
  }
  const uniq = [...new Set(refs)];
  // No reference: the oldest commit of the range, the first one that could have brought the debt in.
  return uniq.length > 0 ? uniq.join(",") : short(commits[commits.length - 1].split("\0")[0]);
}

// initialRange({kind, lastRun, head, samples, minSamples, judgedBefore}) — the range a new entry starts
// with: "<lastRun12>..<head12>", "baseline" (no earlier audit could have seen it), or null for a heavy
// verdict that still waits for samples.
function initialRange({ kind, lastRun, head, samples, minSamples, judgedBefore }) {
  const since = lastRun && head ? `${short(lastRun)}..${short(head)}` : "baseline";
  if (kind !== "heavy") return since;
  if (Number(samples) < Number(minSamples)) return null;
  return judgedBefore ? since : "baseline";
}

module.exports = { prsForRange, initialRange, short };

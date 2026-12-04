"use strict";
// SessionStart repair of the ignore layers (#3166): the cwd repo's exclude and the global ignore
// block first (file work only, so it runs with no time left), then the git-backed steps only while
// the deadline still allows them. Each step fails open; the result is context lines.

const { ensureRepo } = require("../lib/repo-ignore/exclude");
const { applyGlobalLayer } = require("../lib/repo-ignore/global-layer");
const { cleanupGitlinks } = require("../lib/repo-ignore/gitlinks");
const { trackedNotice } = require("../lib/repo-ignore/tracked-target");

const NOTIFY = new Set(["created", "updated", "appended"]);
const FAILED = new Set(["corrupt", "error"]);
const RESOLVE_CAP_MS = 1200;
const TRACKED_CAP_MS = 800;
const REGISTER_CAP_MS = 800;
const CLEANUP_CAP_MS = 1500;

// A deadline whose whole budget is one slice (<capMs>, keeping <reserveMs>) of <dl>.
function subDeadline(dl, capMs, reserveMs) {
  const floor = dl.remainingMs() - dl.sliceMs(capMs, reserveMs);
  return { remainingMs: () => dl.remainingMs() - floor, sliceMs: (cap, reserve = 0) => dl.sliceMs(cap, reserve + floor) };
}

function cleanupLines(r) {
  const out = [];
  if (r.locked) out.push("repo-ignore: skipped gitlink cleanup (index.lock present)");
  if (r.committed > 0) out.push(`repo-ignore: kept ${r.committed} gitlink(s) under .claude/worktrees/ at paths HEAD has committed`);
  if (r.notIgnored > 0) out.push(`repo-ignore: kept ${r.notIgnored} gitlink(s) the ignore rules do not cover`);
  if (r.removed > 0) out.push(`repo-ignore: unstaged ${r.removed} leftover gitlink(s)${r.verified ? "" : ` (verification incomplete: ${r.reason})`}`);
  else if (!r.verified) out.push(`repo-ignore: gitlink cleanup verification failed: ${r.reason}`);
  return out;
}

function runRepoIgnoreRepair({ cwd, deadline, reserveMs = 0 } = {}) {
  const lines = [];
  let main = null;
  try {
    main = ensureRepo(cwd, { allowGit: false }).main;
  } catch (_e) { /* fail-open */ }
  try {
    const g = applyGlobalLayer({ deadline, gitSliceMs: deadline.sliceMs(RESOLVE_CAP_MS, reserveMs), trackedCapMs: TRACKED_CAP_MS, reserveMs });
    for (const f of g.files) {
      if (NOTIFY.has(f.status)) lines.push(`repo-ignore: re-applied agents-managed block to ${f.path}`);
      else if (FAILED.has(f.status)) lines.push(`repo-ignore: could not apply agents-managed block to ${f.path} (${f.status}: ${f.detail})`);
    }
    for (const f of g.files) {
      const notice = trackedNotice(f);
      if (notice !== null) lines.push(`repo-ignore: ${notice}`);
    }
    if (g.resolve.status === "relative") lines.push(`repo-ignore: core.excludesFile is relative (${g.resolve.value}); not applied`);
  } catch (_e) { /* fail-open */ }
  try {
    const t = main === null ? deadline.sliceMs(REGISTER_CAP_MS, reserveMs) : 0;
    if (t > 0) main = ensureRepo(cwd, { allowGit: true, gitTimeoutMs: t }).main;
  } catch (_e) { /* fail-open */ }
  try {
    if (main !== null) lines.push(...cleanupLines(cleanupGitlinks(main, { deadline: subDeadline(deadline, CLEANUP_CAP_MS, reserveMs) })));
  } catch (_e) { /* fail-open */ }
  return lines;
}

module.exports = { runRepoIgnoreRepair };

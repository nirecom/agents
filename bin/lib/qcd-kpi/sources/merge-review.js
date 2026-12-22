"use strict";
// Q-ORC: PRs merged in the window that left review concerns open. A PR reaches its sessions through its closing
// issues (getClosesIssues of each session's intent), matched on repo and number; a session's concern ledgers
// sit in <stateDir>/<sid>.control.
// value = PRs with an open MEDIUM-or-higher row, components.high = PRs with an open HIGH-or-higher row.
const fs = require("fs");
const path = require("path");
const { getClosesIssues } = require("../../../../hooks/workflow-state/session-facts");
const { mergedPrs, inWindow, primaryRepo, refRepo } = require("./gh-issues");

const SID_STATE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

const listDir = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

// A closes-issues entry's repo as lower-case "owner/name": a bare entry is the measured (primary) repo and a
// short "name" takes the primary owner, as clarify-intent normalizes them.
function entryRepo(entry, primary) {
  if (!entry.repo) return primary;
  return entry.repo.includes("/") ? entry.repo.toLowerCase() : `${primary.split("/")[0]}/${entry.repo.toLowerCase()}`;
}

// "owner/name#number" -> [sid]
function sessionsByIssue(roots, primary) {
  const map = new Map();
  for (const f of listDir(roots.stateDir)) {
    const m = f.match(SID_STATE_RE);
    if (!m) continue;
    let issues;
    try { issues = getClosesIssues(m[1], { plansDir: roots.plansDir }); } catch { continue; }
    for (const i of issues) {
      const key = `${entryRepo(i, primary)}#${i.number}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(m[1]);
    }
  }
  return map;
}

// The highest severity rank among a session's open concern-ledger rows (0 when none).
function openRank(roots, sid) {
  const dir = path.join(roots.stateDir, `${sid}.control`);
  let top = 0;
  for (const f of listDir(dir).filter((x) => x.endsWith("-concern-ledger.txt"))) {
    let text;
    try { text = fs.readFileSync(path.join(dir, f), "utf8"); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      if (!line || line.startsWith("#")) continue;
      const [, sev, state] = line.split("|");
      if (state === "open" || state === "reopened") top = Math.max(top, RANK[sev] || 0);
    }
  }
  return top;
}

async function measure(ctx) {
  let prs;
  let primary;
  try {
    prs = (await mergedPrs(ctx, "number,mergedAt,closingIssuesReferences")).filter((p) => inWindow(ctx, p.mergedAt));
    if (prs.length === 0) return { value: 0, components: { high: 0 }, reason: "no PR merged in the window" };
    primary = await primaryRepo(ctx);
  } catch (e) {
    return { unmeasured: `gh failed: ${String((e && e.message) || e).split("\n")[0]}` };
  }
  const bySession = sessionsByIssue(ctx.roots, primary);
  let value = 0;
  let high = 0;
  let unmatched = 0;
  for (const p of prs) {
    const sids = [...new Set((p.closingIssuesReferences || []).flatMap((i) => bySession.get(`${refRepo(i, primary)}#${i.number}`) || []))];
    if (sids.length === 0) { unmatched++; continue; }
    const rank = Math.max(...sids.map((s) => openRank(ctx.roots, s)));
    if (rank >= RANK.MEDIUM) value++;
    if (rank >= RANK.HIGH) high++;
  }
  if (unmatched === prs.length) return { unmeasured: `no merged PR matched a session (unmatched=${unmatched})` };
  return { value, components: { high }, reason: unmatched ? `unmatched=${unmatched}` : null };
}

module.exports = { measure, sessionsByIssue, openRank, RANK };

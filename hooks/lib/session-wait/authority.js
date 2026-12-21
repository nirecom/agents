"use strict";
// judgeWaitWrite(callerSid, targetSid, {isSubagent, pml2Of}) -> {allow, reason, exit} (#3228): who may set or clear a
// session's wait state through bin/pm-state wait. The table: docs/architecture/claude-code/session-wait.md.
// callerSid is the hook input's session_id, never the env. The typed command is the user's own act and skips this.

const path = require("path");

// The repos of the target's issues (its intent's Issues); the home repo when it names none.
function issueReposOf(targetSid) {
  const C = require(path.join(__dirname, "..", "..", "..", "bin", "lib", "pm-notify", "common.js"));
  const { resolveRepo } = require("../issue-identity");
  const home = C.homeRepo();
  let refs = [];
  try { refs = require("../../workflow-state/session-facts").getClosesIssues(targetSid) || []; } catch { refs = []; }
  const repos = [];
  for (const r of refs) {
    const repo = resolveRepo(r, home);
    if (repo && repo.includes("/") && !repos.some((x) => x.toLowerCase() === repo.toLowerCase())) repos.push(repo);
  }
  if (repos.length === 0 && home) repos.push(home);
  return { repos, first: refs[0] || null, home };
}

function defaultPml2Of(repo) {
  const scan = require("../../pm-session/scan");
  return require("../../pm-session/pml2").pml2Of(repo, scan.listActivePms(scan.listPmFilesReport().entries));
}

const typedExit = (targetSid) => `the user types /session-wait --session ${targetSid} <ref>… (or clear)`;
const refuse = (reason, exit) => ({ allow: false, reason, exit });

function judgeWaitWrite(callerSid, targetSid, opts) {
  const o = opts || {};
  const typed = typedExit(targetSid);
  if (o.isSubagent) return refuse("subagent: a subagent may not set a session wait state", `the assigned PM sets it from its main conversation, or ${typed}`);
  if (callerSid === targetSid) return refuse("self: a session may not set its own wait state", `ask the assigned PM; when it is urgent, ${typed}`);
  const pc = require("../pm-review-writer").pmCandidatesOf(targetSid);
  if (!pc || !pc.decided) return refuse(`undecidable: the assigned PM is unknown (${(pc && pc.reason) || "no answer"})`, typed);
  const cands = Array.isArray(pc.cands) ? pc.cands : [];
  if (cands.some((c) => c && c.session_id === callerSid)) return { allow: true, reason: "candidate", exit: "" };
  const t = issueReposOf(targetSid);
  if (cands.length > 0) {
    const issue = t.first ? require("../issue-identity").refDisplay(t.first, t.home) : "<ref>";
    return refuse("not-owner: the caller is not the assigned PM", `ask the assigned PM (bin/pm-state owner --issue ${issue})`);
  }
  const pml2Of = typeof o.pml2Of === "function" ? o.pml2Of : defaultPml2Of;
  if (t.repos.some((repo) => { const w = pml2Of(repo); return Boolean(w && w.session_id === callerSid); })) {
    return { allow: true, reason: "no-owner-pml2", exit: "" };
  }
  const repo = t.repos[0] || "<owner/repo>";
  return refuse("no-owner-not-pml2: no PM owns the issue and the caller is not its repo's PML2", `ask the PML2 of ${repo} (bin/pm-state pml2 --repo ${repo}), or ${typed}`);
}

module.exports = { judgeWaitWrite };

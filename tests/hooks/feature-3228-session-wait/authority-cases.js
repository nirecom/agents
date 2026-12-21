"use strict";
// Fragment of tests/hooks/feature-3228-session-wait.js: the 7 rows of the S3 permission table of judgeWaitWrite.
// No case markers: the dispatcher wraps each call. ctx: the dispatcher's fixtures.
// Assumed contract: judgeWaitWrite(callerSid, targetSid, {isSubagent, pml2Of}) -> {allow, reason, exit}; reason starts
// with the S3 code; the exit text (in exit, else reason) names the S3 way out. The candidates come from
// pm-review-writer pmCandidatesOf, stubbed by the dispatcher (ctx.setCandidates) before authority.js loads, and
// pml2Of(repo) -> the PML2 PM entry {session_id, id} of repo or null, called with the target's issue repo (o/r).

const { test } = require("node:test");
const assert = require("node:assert");

module.exports = function authorityCases(ctx) {
  const { P, AUTH, nextSid, setCandidates, workflowWithIssue } = ctx;
  const PM_A = P.uuid(0x3228a001);
  const PM_B = P.uuid(0x3228a002);
  const PML2 = P.uuid(0x3228a003);
  const cand = (sid, id) => ({ id, name: `PM-${id}`, session_id: sid });
  const decided = (cands) => ({ decided: true, cands, undecided: [], reason: cands.length ? "" : "no-owner" });
  const pml2Is = (sid) => (repo) => (String(repo).toLowerCase() === "o/r" && sid ? { session_id: sid, id: "pm-pml2aaaaaa" } : null);
  const judge = (caller, target, o = {}) => AUTH.judgeWaitWrite(caller, target, Object.assign({ isSubagent: false, pml2Of: pml2Is(PML2) }, o));
  const textOf = (r) => `${r && r.reason} ${r && r.exit}`;
  const TYPED = /\/session-wait --session \S+/;
  function refused(r, code, exitRe) {
    assert.ok(r && r.allow === false, JSON.stringify(r));
    assert.match(String(r.reason), new RegExp(`^${code}(?![\\w-])`), JSON.stringify(r));
    assert.match(textOf(r), exitRe, JSON.stringify(r));
  }
  const allowed = (r) => assert.ok(r && r.allow === true, JSON.stringify(r));

  return {
    table() {
      test("row 1: a subagent caller is refused (subagent), even when it is the assigned PM; the way out is the typed command", () => {
        const t = workflowWithIssue();
        setCandidates(decided([cand(PM_A, "pm-aaaaaaaaaa")]));
        refused(judge(PM_A, t, { isSubagent: true }), "subagent", TYPED);
      });
      test("row 2: the target itself is refused (self); the way out names the assigned PM and the typed command", () => {
        const t = workflowWithIssue();
        setCandidates(decided([cand(PM_A, "pm-aaaaaaaaaa")]));
        refused(judge(t, t), "self", TYPED);
      });
      test("row 3: pmCandidatesOf undecided -> undecidable; the way out is the typed command", () => {
        const t = workflowWithIssue();
        setCandidates({ decided: false, cands: [], undecided: [{ ref: "#7701", reason: "timeout" }], reason: "owner-undecidable: #7701=timeout" });
        refused(judge(PM_A, t), "undecidable", TYPED);
      });
      test("row 4: a decided candidate is allowed (several holders: each one)", () => {
        const t = workflowWithIssue();
        setCandidates(decided([cand(PM_A, "pm-aaaaaaaaaa")]));
        allowed(judge(PM_A, t));
        setCandidates(decided([cand(PM_A, "pm-aaaaaaaaaa"), cand(PM_B, "pm-bbbbbbbbbb")]));
        allowed(judge(PM_B, t));
      });
      test("row 5: a PM outside the candidates is refused (not-owner); the way out is bin/pm-state owner --issue", () => {
        const t = workflowWithIssue();
        setCandidates(decided([cand(PM_A, "pm-aaaaaaaaaa")]));
        refused(judge(PM_B, t), "not-owner", /bin\/pm-state owner --issue/);
        refused(judge(PML2, t), "not-owner", /bin\/pm-state owner --issue/);
      });
      test("row 6: no candidate (no-owner) and the caller is the PML2 of the target issue's repo -> allowed", () => {
        const t = workflowWithIssue();
        setCandidates(decided([]));
        allowed(judge(PML2, t));
      });
      test("row 7: no candidate and the caller is a PML1 or not a PM -> no-owner-not-pml2; the way out is the PML2 or the typed command", () => {
        const t = workflowWithIssue();
        setCandidates(decided([]));
        refused(judge(PM_A, t), "no-owner-not-pml2", TYPED);
        refused(judge(nextSid(), t), "no-owner-not-pml2", TYPED);
        refused(judge(PML2, t, { pml2Of: pml2Is(null) }), "no-owner-not-pml2", TYPED);
      });
    },
  };
};

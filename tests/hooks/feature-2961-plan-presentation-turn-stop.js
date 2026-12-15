#!/usr/bin/env node
// tests/hooks/feature-2961-plan-presentation-turn-stop.js
// Tests: hooks/stop-confirm-plan-guard/settle.js, hooks/lib/presentation-turn.js, hooks/lib/plan-link-turn-check.js, hooks/lib/presentation-turn/block-reasons.js, hooks/lib/confirm-continuation.js
// Tags: TL2, hooks, stop-confirm-plan-guard, plan-presentation-turn, pre-confirm-audit, presentation-receipt, confirm-plan, continue-target, scope:issue-specific
// TL3 gap: a real model turn that ends while the pre-confirm audit subagent is still running; here
// the transcript, the turn markers and the audit ledger are written by the fixture.
// #2961: the Stop guard asks for the plan-link line, writes the receipt and continues only in a plan
// presentation turn; a mid-turn gets none of them on any gate value, and unknown readiness keeps
// the legacy behaviour.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after: afterAll, test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2961ps-"));
fs.mkdirSync(path.join(SCRATCH, "no-transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SCRATCH, "no-transcripts");
process.env.PLAN_SYNC_REMOTE_URL = "";
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.PLAN_LANG;
delete process.env.CONV_LANG;
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const SC = require("./feature-2961-plan-presentation-turn/stop-cases");
const UC = require("./feature-2961-plan-presentation-turn/undecidable-cases");
const CT = require("./feature-2961-plan-presentation-turn/continue-target-cases");

caseBegin("mid-turn-owes-no-link", "hooks/lib/plan-link-turn-check.js");
for (const gate of ["ON", "ERROR", "OFF"]) {
  test(`gate ${gate}: a mid-turn gets no plan-link block, no receipt, no continue`, () => SC.midTurn(gate));
}
caseEnd();

caseBegin("presentation-turn-unchanged", "hooks/stop-confirm-plan-guard/settle.js");
for (const gate of ["ON", "ERROR", "OFF"]) {
  test(`gate ${gate}: a plan presentation turn behaves as before`, () => SC.presentationTurn(gate));
}
caseEnd();

caseBegin("upstream-intent-rewrite", "hooks/lib/confirm-continuation.js");
test("an approved intent rewritten unchanged owes nothing; edited, it follows TR1", SC.upstreamIntent);
caseEnd();

caseBegin("unknown-readiness-is-legacy", "hooks/lib/presentation-turn/block-reasons.js");
test("corrupt state (every gate) and a throwing key computation keep the legacy Stop behaviour", SC.unknownIsLegacy);
caseEnd();

caseBegin("no-readinessFor-fallback", "hooks/lib/confirm-continuation.js");
test("presentedArtifacts* without readinessFor do not present a not-ready stage", UC.presentedFallback);
caseEnd();

caseBegin("undecidable-unwritten-filter", "hooks/stop-confirm-plan-guard/settle.js");
test("recordUndecidable neither records nor reports a not-ready stage", UC.undecidableUnwritten);
caseEnd();

// #2935 S6: the continue target is the current member (currentMember).
caseBegin("continue-goes-to-current-member", "hooks/stop-confirm-plan-guard/settle.js");
test("intent and outline presented together: only the current outline continues, intent keeps no mark", CT.currentOnly);
test("only a non-current member presented: no continue, its receipt keeps no mark", CT.noCurrentMatch);
caseEnd();

// The link-line shapes a turn may close on (URL line, path / unavailable line, #2935 `pr` line). The
// recognizer is module-private, so each candidate is put last after a known outline URL line: the run
// holds the outline line only when the candidate is itself a link line.
caseBegin("link-line-shapes-table", "hooks/lib/plan-link-turn-check.js");
const assert = require("node:assert/strict");
const LT = require("../../hooks/lib/plan-link-turn-check.js");
const { REASON_TEXT } = require("../../hooks/lib/plan-link.js");
const OUT_URL = "https://ex.invalid/o/r/blob/main/outline.md";
const PR_URL = "https://github.com/o/r/pull/12";
const LINE_CASES = [
  { name: "url-bare", line: "intent: https://ex.invalid/a/intent.md", want: true },
  { name: "url-with-inline-code-path", line: "detail: https://ex.invalid/d.md (`/plans/detail.md`)", want: true },
  { name: "url-unknown-label", line: "plan: https://ex.invalid/x.md", want: false },
  { name: "url-capitalized-label", line: "Intent: https://ex.invalid/a.md", want: false },
  { name: "url-non-http-scheme", line: "intent: ftp://ex.invalid/a.md", want: false },
  { name: "url-trailing-prose", line: "intent: https://ex.invalid/a.md see above", want: false },
  { name: "url-path-without-backticks", line: "intent: https://ex.invalid/a.md (/plans/a.md)", want: false },
  { name: "path-no-url", line: "outline: `/plans/o.md` (no URL: plan-sync-off)", want: true },
  { name: "path-no-url-matching-reason-text", line: `outline: \`/plans/o.md\` (no URL: plan-sync-off) — ${REASON_TEXT["plan-sync-off"]}`, want: true },
  { name: "path-no-url-other-reasons-text", line: `outline: \`/plans/o.md\` (no URL: plan-sync-off) — ${REASON_TEXT["not-published"]}`, want: false },
  { name: "path-no-url-free-text", line: "outline: `/plans/o.md` (no URL: plan-sync-off) — whatever", want: false },
  { name: "path-unknown-reason", line: "outline: `/plans/o.md` (no URL: bogus-reason)", want: false },
  { name: "unavailable", line: "intent: (unavailable: no-artifact)", want: true },
  { name: "unavailable-matching-reason-text", line: `intent: (unavailable: no-artifact) — ${REASON_TEXT["no-artifact"]}`, want: true },
  { name: "unavailable-wrong-text", line: "intent: (unavailable: no-artifact) — nope", want: false },
  { name: "unavailable-spelled-no-url", line: "intent: (no URL: no-artifact)", want: false },
  { name: "pr-line", line: `pr: ${PR_URL} (#12 abcdef0)`, want: true },
  { name: "pr-line-http", line: "pr: http://ex.invalid/pull/1 (#1 0000000)", want: true },
  { name: "pr-uppercase-sha", line: `pr: ${PR_URL} (#12 ABCDEF0)`, want: false },
  { name: "pr-sha-eight-chars", line: `pr: ${PR_URL} (#12 abcdef01)`, want: false },
  { name: "pr-number-without-hash", line: `pr: ${PR_URL} (12 abcdef0)`, want: false },
  { name: "pr-without-suffix", line: `pr: ${PR_URL}`, want: false },
  { name: "pr-capitalized-label", line: `PR: ${PR_URL} (#12 abcdef0)`, want: false },
];
test("each candidate line extends the link run exactly when it has a link-line shape", () => {
  for (const { name, line, want } of LINE_CASES) {
    const text = `The outline is ready.\n\noutline: ${OUT_URL}\n${line}`;
    assert.equal(LT.inTrailingLinkRun(text, { stage: "outline", url: OUT_URL }), want, name);
  }
});
test("PR_LINE_RE captures the URL; a pr run matches only its own URL, #N and head SHA", () => {
  const OWN = { url: PR_URL, number: "12", headShas: ["abcdef0" + "1".repeat(33)] };
  const PR_CASES = [
    { name: "pr-closes-on-own-url", link: OWN, want: true },
    { name: "pr-own-sha-among-versions", link: { ...OWN, headShas: ["9".repeat(40), OWN.headShas[0]] }, want: true },
    { name: "pr-other-url", link: { ...OWN, url: "https://github.com/o/r/pull/13" }, want: false },
    { name: "pr-empty-url", link: { ...OWN, url: "" }, want: false },
    { name: "pr-other-number", link: { ...OWN, number: "13" }, want: false },
    { name: "pr-other-sha", link: { ...OWN, headShas: ["abcdef1" + "1".repeat(33)] }, want: false },
    { name: "pr-record-without-number", link: { url: PR_URL, headShas: OWN.headShas }, want: false },
    { name: "pr-record-without-sha", link: { url: PR_URL, number: "12" }, want: false },
  ];
  assert.equal(LT.PR_LINE_RE.exec(`pr: ${PR_URL} (#12 abcdef0)`)[1], PR_URL, "capture group 1 is the URL");
  for (const { name, link, want } of PR_CASES) {
    assert.equal(LT.inTrailingLinkRun(`Ready for review.\n\npr: ${PR_URL} (#12 abcdef0)`, { stage: "pr", ...link }), want, name);
  }
});
caseEnd();

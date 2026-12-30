"use strict";
// Tests: bin/render-final-report/notes.js, hooks/stop-verbatim-display-guard.js
// Tags: feature-3013, stop-guard, final-report, worktree-notes, notes-merge, lane-a, scope:issue-specific, TL2, pwsh-not-required
// #3013: a report with a Related Tasks line merged by notes.js (`- #N #M #K <title>`) must pass the Stop
// guard once it is shown as registered. A pass (rc 0, no block) is also what an early exit looks like, so
// the control (one heading dropped from the shown text) runs on the same fixture and must block; only
// then does the pass count as an inspected pass.
// TL3 gap: a live model re-emitting the merged line verbatim in a real Stop event.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const F = require("../lib/worktree-leftover-fixture");
const V = require("../lib/verbatim-display-fixture");

const N = require(F.rel("bin/render-final-report/notes.js"));
const S = require(F.rel("hooks/lib/final-report-schema.js"));

const restoreIsolation = isolate();
const SB = F.makeBase("f3013-");
after(() => {
  restoreIsolation();
  fs.rmSync(SB, { recursive: true, force: true });
});

const PRO = (n) => ` <!-- promoted: #${n} -->`;
const ENV = {
  PR_NUMBER: "42", PR_TITLE: "Do it", PR_URL: "https://x/pr/42", PR_STATE: "MERGED", BRANCH: "feature/x",
  WORKTREE_PATH: "C:/wt/x", CREATED_DATE: "2026-11-01", BACKUP_MANIFEST_PATH: "C:/bk/m.json", BRANCH_DELETED: "yes",
};
const OUTCOME = { issues: [{ issueNumber: 7, state: "closed", historyEntry: true, issueClosed: true, sentinelsPosted: true, wipCleared: true }] };
const MERGED_TITLE = "Child task title";
const MERGED_LINE = `- #11 #12 #13 ${MERGED_TITLE}`;

// A Final Report whose Related Tasks come from the real compressNotesSections over three same-body promoted entries.
function mergedReport(sid, relatedOverride) {
  const notes = ["# Worktree Notes", "", "## RelatedTasks",
    `- ${MERGED_TITLE}${PRO(11)}`, `- ${MERGED_TITLE}${PRO(12)}`, `- ${MERGED_TITLE}${PRO(13)}`, ""].join("\n");
  const sections = N.compressNotesSections(notes, { backupPath: "C:/bk/WORKTREE_NOTES.backup.md" });
  return S.renderFinalReport(sid, {
    env: ENV, outcome: OUTCOME, closesIssues: [7], supervisorState: null,
    notesSections: { bugs: sections.BugsFound, related: relatedOverride || sections.RelatedTasks, next: sections.NextTasks },
  });
}

// guard(tag, body, said) — a Stop after `body` was registered and `said` was printed. Both closing marks are
// complete, so the only thing that can block is the body itself.
function guard(tag, body, said) {
  const sid = V.newSession(tag, { from: null });
  V.placeEntry(sid, V.REPORT, body.trim());
  V.say(sid, said);
  return V.stop(sid, V.DISPLAY);
}
function assertPasses(r, what) {
  assert.strictEqual(r.rc, 0, `${what}: rc 0: ${r.out} ${r.err}`);
  assert.strictEqual(r.block, false, `${what}: no block: ${r.out}`);
}

// The same report printed without one heading must block and hand the whole report back.
function dropHeadingControl(tag, body = mergedReport(tag)) {
  const heading = "### Merged PR";
  assert.ok(body.split("\n").includes(heading), `fixture: heading present before the drop: ${heading}`);
  const r = guard(tag, body, body.split("\n").filter((l) => l !== heading).join("\n"));
  assert.strictEqual(r.block, true, `the control must block (else the fixture hits an early exit): ${r.out} ${r.err}`);
  assert.ok(r.reason.includes(body.trim()), `the reason must hold the registered report:\n${r.reason}`);
}

caseBegin("control-dropped-heading-blocks", "hooks/stop-verbatim-display-guard.js");
test("control-dropped-heading-blocks", () => dropHeadingControl("m-ctl-heading"));
caseEnd();

// The guard compares with the registered text and no longer looks for placeholders (#3382).
caseBegin("unfilled-token-after-the-report-passes", "hooks/stop-verbatim-display-guard.js");
test("unfilled-token-after-the-report-passes", () => {
  const body = mergedReport("m-token");
  assertPasses(guard("m-token", body, `${body}\n<UNFILLED_TOKEN>`), "the report followed by a <TOKEN> line");
});
caseEnd();

caseBegin("merged-line-report-is-rendered-by-notes", "bin/render-final-report/notes.js");
test("merged-line-report-is-rendered-by-notes", () => {
  const report = mergedReport("m-fixture");
  assert.ok(report.split("\n").includes(MERGED_LINE), `the Related Tasks must hold the merged line:\n${report}`);
  assert.strictEqual(report.split("\n").filter((l) => l.includes(MERGED_TITLE)).length, 1, "the title appears on one line only");
  assert.deepStrictEqual(report.match(/<[A-Z][A-Z0-9_]+>/g), null, "no unsubstituted <TOKEN>");
});
caseEnd();

caseBegin("merged-line-report-passes-the-guard", "hooks/stop-verbatim-display-guard.js");
test("merged-line-report-passes-the-guard", () => {
  dropHeadingControl("m-pass-ctl");
  const report = mergedReport("m-pass");
  assert.ok(report.split("\n").includes(MERGED_LINE), "fixture: the report carries the merged line");
  assertPasses(guard("m-pass", report, report), "a report with a merged line");
});
caseEnd();

// The real renderer CLI (the 1886 compression test's TL2 path), fed a notes file of same-body promoted entries.
caseBegin("real-cli-renders-one-merged-related-tasks-line", "bin/render-final-report/notes.js");
test("real-cli-renders-one-merged-related-tasks-line", () => {
  const sid = "m-cli";
  const nums = Array.from({ length: 25 }, (_, i) => 701 + i);
  const notesPath = path.join(SB, "WORKTREE_NOTES.md");
  fs.writeFileSync(notesPath, ["# Worktree Notes", "", "## BugsFound", "- (none)", "", "## RelatedTasks",
    ...nums.map((n) => `- same child task${PRO(n)}`), "", "## NextTasks", "- (none)", ""].join("\n"));
  V.writeEnvFile(sid, { NOTES_BACKUP_PATH: notesPath.replace(/\\/g, "/") });
  const lines = V.register(sid, V.REPORT, { cwd: SB }).split("\n");
  const start = lines.indexOf("### Related Tasks");
  assert.ok(start >= 0, "### Related Tasks heading present");
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("### "));
  const block = (end < 0 ? rest : rest.slice(0, end)).filter((l) => l.trim() !== "");
  const merged = block.filter((l) => l.startsWith(`- ${nums.slice(0, 3).map((n) => `#${n}`).join(" ")} `));
  assert.strictEqual(merged.length, 1, `exactly one merged line:\n${block.join("\n")}`);
  assert.strictEqual(merged[0], `- ${nums.map((n) => `#${n}`).join(" ")} same child task`);
  assert.ok(block.length <= N.COMPRESSED_LIST_MAX, `the block stays within the list max: ${block.length}`);
});
caseEnd();

caseBegin("guard-does-not-read-the-line-shape", "hooks/stop-verbatim-display-guard.js");
test("guard-does-not-read-the-line-shape", () => {
  const odd = mergedReport("m-shape", "- free text #99 #98 without the usual head");
  dropHeadingControl("m-shape-ctl", odd);
  assertPasses(guard("m-shape", odd, odd), "a report whose notes line has another shape");
});
caseEnd();

// #2019: a `<!-- disposed: <kind> -->` entry is settled in the PR, so the report omits it; a high entry
// stays verbatim (body lines kept) whatever the new pr-scope / instance / loc markers beside it.
caseBegin("disposed-hidden-high-verbatim-2019", "bin/render-final-report/notes.js");
test("disposed-hidden-high-verbatim-2019", () => {
  const notes = ["# Worktree Notes", "", "## BugsFound",
    "- Disposed bug title <!-- severity: medium --> <!-- pr-scope: this-pr --> <!-- disposed: fixed -->",
    "- High bug title <!-- severity: high --> <!-- instance: rename fails with EPERM --> <!-- loc: bin/x.js:4 --> <!-- pr-scope: other -->",
    "  second body line of the high bug",
    "- Plain medium bug <!-- severity: medium --> <!-- pr-scope: other -->", ""].join("\n");
  const out = N.compressNotesSections(notes, { backupPath: "C:/bk/WORKTREE_NOTES.backup.md" }).BugsFound;
  assert.ok(!out.includes("Disposed bug title"), `a disposed entry is hidden:\n${out}`);
  assert.ok(out.includes("High bug title"), `the high entry is listed:\n${out}`);
  assert.ok(out.includes("second body line of the high bug"), `the high entry keeps its body verbatim:\n${out}`);
  assert.ok(out.includes("Plain medium bug"), `an undisposed medium entry is still listed:\n${out}`);
});
caseEnd();

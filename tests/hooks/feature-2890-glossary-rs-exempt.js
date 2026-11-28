"use strict";
// Tests: hooks/workflow-state/glossary-check/scope/artifact.js, bin/check-glossary-drift
// Tags: TL2, hooks, glossary, glossary-check, append-only, scope:issue-specific
// #2890: the append-only records (docs/changelog/, docs/history/, docs/history.md, root CHANGELOG.md)
// are stream records that are never rewritten, so a drift finding there cannot be fixed; they must
// never enter an R-S scope, whatever step classify() gives them. Look-alikes and the retired
// changelog/ stay in. classify is a constant in R1, so the exclusion is checked apart from it.
// TL3 gap (what this test does NOT catch):
// - a real commit of a records-only change pushed through the commit gate by a claude session.
// Fixture: tests/lib/glossary-check-fixture.js.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restoreIsolation = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "g2890-transcripts-"));
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.CLAUDE_CODE_SESSION_ID;
process.chdir(os.tmpdir());

const F = require("../lib/glossary-check-fixture");
const { loadStepInputs } = require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/scope"));

const WORD = F.VARIANT;
const BODY = `# Note\n\nEach ${WORD} is checked.\n`;
const DRIFT_RE = /DRIFT: (\S+) "([^"]*)" -> "([^"]*)" at (.+):(\d+)\s*$/;
const driftFiles = (text) => String(text).split(/\r?\n/).map((l) => DRIFT_RE.exec(l)).filter(Boolean).map((m) => F.slash(m[4]));

// An exception inside a case counts as one failure, so the verdict sees it.
function guarded(name, fn) {
  try {
    fn();
  } catch (e) {
    F.check(`${name} ran to the end`, false, (e && e.stack) || e);
  }
}
const verdict = (label, fn) => () => noNewFailures(F.failureCount, () => guarded(label, fn));
after(() => {
  restoreIsolation();
  F.finish();
});

function load(sid, step, repoDir) {
  const r = loadStepInputs(sid, step, { repoDir });
  if (!r.ok) throw new Error(`loadStepInputs(${step}) failed: ${r.error} ${r.detail || ""}`);
  return r;
}
const pathsOf = (loaded) => loaded.artifact.files.map((f) => f.path);
const dry = (sid, step, cwd) => F.drift(sid, step, cwd, false);

const RECORDS = ["CHANGELOG.md", "docs/changelog/2026.md", "docs/history.md", "docs/history/2025.md"];
// No case variant: on a case-insensitive file system docs/Changelog/ is the docs/changelog/ record dir.
const LOOKALIKES = ["changelog/2026.md", "docs/changelog-x.md", "docs/historyx.md", "sub/CHANGELOG.md", "tests/foo-changelog.md"];

caseBegin("append-only records are left out of every staged-file scope", "hooks/workflow-state/glossary-check/scope/artifact.js");
test("R1: append-only records are left out of every staged-file scope", verdict("R1", () => {
  const { artifactRS } = require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/scope/artifact.js"));
  const repo = F.mkRepo("r1");
  for (const rel of RECORDS.concat(LOOKALIKES)) F.stageFile(repo, rel, BODY);
  for (const step of ["review_docs", "review_security"]) {
    const r = artifactRS(repo, step, () => step);
    const got = r.ok ? r.artifact.files.map((f) => f.path) : [];
    F.check(`R1 ${step}: scope is exactly the look-alikes`, r.ok && JSON.stringify(got) === JSON.stringify([...LOOKALIKES].sort()), JSON.stringify(r.ok ? got : r));
  }
}));
caseEnd();

caseBegin("a records-only commit leaves the docs scope empty and the drift check quiet", "bin/check-glossary-drift");
test("R2: a records-only commit leaves the docs scope empty and the drift check quiet", verdict("R2", () => {
  const repo = F.mkRepo("r2");
  for (const rel of ["docs/changelog/2026.md", "docs/history/2025.md", "docs/history.md"]) F.stageFile(repo, rel, BODY);
  const sid = F.seedSession("r2", "review_docs", { cwd: repo });
  const docs = load(sid, "review_docs", repo);
  F.check("R2 review_docs scope is empty", docs.artifact.empty === true && pathsOf(docs).length === 0, JSON.stringify(pathsOf(docs)));
  const d = dry(sid, "review_docs", repo);
  F.check("R2 check-glossary-drift --step review_docs exits 0 with no DRIFT line", d.code === 0 && driftFiles(d.out).length === 0, `exit=${d.code} ${d.out}${d.err}`);
  F.stageFile(repo, "docs/changelog-notes.md", BODY);
  const control = dry(sid, "review_docs", repo);
  F.check("R2 control: a look-alike docs file is still reported", control.code === 1 && driftFiles(control.out).includes("docs/changelog-notes.md"), `exit=${control.code} ${control.out}`);
}));
caseEnd();

// #3169: an R-A artifact's first H1 line and its `**Title:**` line before the first H2 carry the
// issue title verbatim, so the scan blanks them in place; any other H1 or Title line is prose.
// The lines stay in the approval range and the fingerprint, so a title edit still stales the record.
const RA = [["clarify_intent", "intent"], ["outline", "outline"], ["detail", "detail"]];
const H1_RE = /^# [A-Za-z]+\n\n/;
const LATE = `# Second ${WORD} heading\n**Title:** the ${WORD} again\n`;
// Lines 1 and 3 are the title lines, 7 the body finding, 8 and 9 a later H1 and Title line.
const titled = (artifact) => F.planBody(artifact, WORD)
  .replace(H1_RE, (m) => `${m.slice(0, -2)} — the ${WORD} fix\n\n**Title:** fix every ${WORD}\n\n`)
  .replace("is checked.\n", `is checked.\n${LATE}`);
// A second H1 before the first H2 (line 3) is not the first H1.
const secondH1 = (artifact) => F.planBody(artifact, F.TERM).replace(H1_RE, (m) => `${m}# Another ${WORD} heading\n\n`);
// No H1 before the first H2: the H1 and Title lines after it (lines 4 and 5) are prose.
const afterH2 = (artifact) => F.planBody(artifact, F.TERM).replace(H1_RE, "")
  .replace("is checked.\n", `is checked.\n# The ${WORD} heading\n**Title:** the ${WORD} title\n`);

function raSession(tag, step, body) {
  const repo = F.mkRepo(tag);
  const opts = { cwd: repo };
  if (step === "clarify_intent") opts.intentBody = body;
  else opts.planBody = body;
  return { repo, sid: F.seedSession(tag, step, opts) };
}
const driftLinesIn = (text, sid, artifact) => String(text).split(/\r?\n/).map((l) => DRIFT_RE.exec(l)).filter(Boolean)
  .filter((m) => F.slash(m[4]).endsWith(`${sid}-${artifact}.md`)).map((m) => Number(m[5])).sort((a, b) => a - b);

function titleRows(label, build, want) {
  for (const [step, artifact] of RA) {
    const s = raSession(`t-${label}-${artifact}`, step, build(artifact));
    const d = dry(s.sid, step, s.repo);
    const got = driftLinesIn(d.out, s.sid, artifact);
    F.check(`T ${step} ${label}: DRIFT lines are ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want),
      `exit=${d.code} got=${JSON.stringify(got)} ${d.out}${d.err}`);
  }
}

caseBegin("the first H1 and the Title line before the first H2 are not scanned (#3169)", "bin/check-glossary-drift");
test("T1: the first H1 and the Title line before the first H2 are not scanned", verdict("T1", () => {
  titleRows("first H1 + Title before H2 blanked, later lines keep their numbers", titled, [7, 8, 9]);
}));
caseEnd();

caseBegin("a second H1 and Title or H1 lines after the first H2 are still scanned (#3169)", "bin/check-glossary-drift");
test("T2: a second H1 and Title or H1 lines after the first H2 are still scanned", verdict("T2", () => {
  titleRows("second H1 before H2 (control)", secondH1, [3]);
  titleRows("H1 and Title after the first H2, no H1 before it (control)", afterH2, [4, 5]);
}));
caseEnd();

caseBegin("a title edit still stales the glossary record (#3169)", "hooks/workflow-state/glossary-check/record.js");
test("T3: a title edit still stales the glossary record", verdict("T3", () => {
  const R = F.mod("hooks/workflow-state/glossary-check/record.js");
  if (!R) return;
  for (const [step, artifact] of RA) {
    const s = raSession(`t-stale-${artifact}`, step, titled(artifact));
    const r = F.drift(s.sid, step, s.repo, true);
    F.check(`T3 ${step} precondition: --record writes a record`, !!F.recordOf(s.sid, step), `exit=${r.code} ${r.out}${r.err}`);
    const before = R.evaluateGlossaryCheck(s.sid, step, F.readState(s.sid), { repoDir: s.repo });
    F.check(`T3 ${step} precondition: the fresh record evaluates current or unresolved, not stale`,
      !!before && before.code !== "glossary-check-stale", JSON.stringify(before));
    const p = F.planPath(s.sid, artifact);
    fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(`fix every ${WORD}`, "fix every glossary entry"));
    const v = R.evaluateGlossaryCheck(s.sid, step, F.readState(s.sid), { repoDir: s.repo });
    F.check(`T3 ${step}: editing only the Title line stales the record (artifact changed)`,
      !!v && v.ok === false && v.code === "glossary-check-stale" && JSON.stringify((v.detail && v.detail.changed) || []).includes("artifact"),
      JSON.stringify(v));
  }
}));
caseEnd();

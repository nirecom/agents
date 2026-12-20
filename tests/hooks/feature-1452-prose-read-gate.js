"use strict";
// Tests: hooks/block-case-markers.js, hooks/lib/block-case-markers/prose-read.js, hooks/lib/test-gates/move-source-pool/pool.js, hooks/pre-commit.d/checks/tests-frontmatter.js, hooks/pre-commit.d/checks/tests-frontmatter/prose-read-gate.js, hooks/pre-commit.d/lib/support.js
// Tags: TL2, hooks, edit-time, pre-commit, prose-read, scope:issue-specific
// #1452: the prose-read check is wired into the edit-time hook (block-case-markers.js) and the
// tests-frontmatter pre-commit check. A new read of a prompt/docs .md blocks with the rules/test.md
// section and the WORKFLOW_OFF exit; reads carried over from HEAD or from a move source pass;
// WORKFLOW_OFF (not WORKTREE_OFF) lets it through with a notice.
// TL3 gap (what this test does NOT catch):
// - a live Claude Code session writing through the real PreToolUse wiring, and a real git commit
// Mitigation: the hook gets the PreToolUse JSON and the pre-commit runner drives the shipped check.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f1452-gate-"));
const NEUTRAL = path.join(ROOT, "cwd");
const DECOY = path.join(ROOT, "decoy");
const EMPTY = path.join(ROOT, "transcripts");
for (const d of [NEUTRAL, DECOY, EMPTY]) fs.mkdirSync(d);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const F = require("./feature-1452-prose-read-gate/fixtures");
const { git, writeRel, stage, body, mismatchBody, jsBody, JS_READ, L1, L1B, L2, SECTION, EXIT_WORDS, proseHighs } = F;
const { mkRepo } = F.make({ ROOT, NEUTRAL, gitInit });
const { write, edit, pc } = F.makeIo({ NEUTRAL, EMPTY });

const T = "tests/bin/t.sh";
const TJ = "tests/bin/t.js";
const SRC = "tests/bin/src.sh";
const DEST = "tests/bin/dest.sh";
const approve = (h) => assert.strictEqual(h.decision, "approve", h.show);
function proseBlock(h, rel) {
  assert.strictEqual(h.decision, "block", h.show);
  const hit = proseHighs(h.reason).find((l) => l.includes(rel));
  assert.ok(hit || (h.reason.includes("code=PROSE_TEXT_READ") && h.reason.includes(rel)), `a PROSE_TEXT_READ line naming ${rel}: ${h.show}`);
}
let sidSeq = 0;
const newSid = () => `s-1452-${process.pid}-${++sidSeq}`;

// ---- edit time ----

caseBegin("edit-new-write-blocks-with-guidance", "hooks/lib/block-case-markers/prose-read.js");
test("a Write of a new test that reads a prompt blocks, naming the code, the file and the WORKFLOW_OFF exit", () => {
  const h = write(mkRepo(), T, body([L1]));
  proseBlock(h, T);
  for (const w of [SECTION, ...EXIT_WORDS]) assert.ok(h.reason.includes(w), `the reason carries ${w}: ${h.show}`);
});
caseEnd();

caseBegin("edit-js-new-write-blocks", "hooks/block-case-markers.js");
test("a Write of a new JS test that reads a prompt with readFileSync blocks; the same test without the read is approved", () => {
  proseBlock(write(mkRepo(), TJ, jsBody([JS_READ])), TJ);
  approve(write(mkRepo(), TJ, jsBody([])));
});
caseEnd();

caseBegin("edit-adding-a-read-blocks", "hooks/block-case-markers.js");
test("an Edit that adds a read beyond HEAD blocks; an Edit that keeps HEAD's reads is approved", () => {
  const repo = mkRepo({ [T]: body([L1]) });
  proseBlock(edit(repo, T, L1, `${L1}\n${L1B}`), T);
  approve(edit(repo, T, L1, `${L1}\necho more`));
});
caseEnd();

caseBegin("edit-pool-deleted-source-approves", "hooks/lib/test-gates/move-source-pool/pool.js");
test("a Write of reads moved from a source deleted in the working tree is approved; with the source intact it blocks", () => {
  const moved = mkRepo({ [SRC]: body([L1, L2]) });
  fs.rmSync(path.join(moved, ...SRC.split("/")));
  approve(write(moved, DEST, body([L1, L2])));
  proseBlock(write(mkRepo({ [SRC]: body([L1, L2]) }), DEST, body([L1, L2])), DEST);
});
caseEnd();

caseBegin("edit-workflow-off-bypasses-with-notice", "hooks/block-case-markers.js");
test("under the session's WORKFLOW_OFF the Write is approved with a PROSE_READ_BYPASSED notice", () => {
  const sid = newSid();
  F.marker(sid, "workflow-off");
  const h = write(mkRepo(), T, body([L1]), sid, { CLAUDE_CODE_SESSION_ID: sid });
  approve(h);
  assert.ok(h.context.includes("PROSE_READ_BYPASSED"), h.show);
});
caseEnd();

caseBegin("edit-workflow-off-keeps-other-checks", "hooks/block-case-markers.js");
test("under WORKFLOW_OFF a language mismatch in the same Write still blocks, with no prose-read HIGH", () => {
  const sid = newSid();
  F.marker(sid, "workflow-off");
  const h = write(mkRepo(), T, mismatchBody([L1]), sid, { CLAUDE_CODE_SESSION_ID: sid });
  assert.strictEqual(h.decision, "block", h.show);
  assert.ok(h.reason.includes("code=TEST_LANGUAGE_MISMATCH"), h.show);
  assert.ok(!h.reason.includes("code=PROSE_TEXT_READ"), h.show);
});
caseEnd();

caseBegin("edit-worktree-off-does-not-bypass", "hooks/block-case-markers.js");
test("a WORKTREE_OFF marker alone does not bypass the check", () => {
  const sid = newSid();
  F.marker(sid, "worktree-off");
  proseBlock(write(mkRepo(), T, body([L1]), sid, { CLAUDE_CODE_SESSION_ID: sid }), T);
});
caseEnd();

// ---- pre-commit ----

caseBegin("commit-new-read-blocks-with-guidance", "hooks/pre-commit.d/checks/tests-frontmatter/prose-read-gate.js");
test("a staged new test that reads a prompt blocks, naming the rules/test.md section and the exit", () => {
  const repo = mkRepo();
  stage(repo, { [T]: body([L1]) });
  const p = pc(repo, "prose-read");
  assert.strictEqual(p.rc, 1, p.show);
  assert.ok(proseHighs(p.text).some((l) => l.includes(T)), p.show);
  for (const w of [SECTION, ...EXIT_WORDS]) assert.ok(p.text.includes(w), `the output carries ${w}: ${p.show}`);
  const all = pc(repo, null);
  assert.strictEqual(all.rc, 1, all.show);
  assert.ok(all.text.includes("code=PROSE_TEXT_READ"), all.show);
});
caseEnd();

caseBegin("commit-js-new-read-blocks", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("a staged new JS test that reads a prompt with readFileSync blocks; without the read it passes", () => {
  const a = mkRepo();
  stage(a, { [TJ]: jsBody([JS_READ]) });
  const p = pc(a, "prose-read");
  assert.strictEqual(p.rc, 1, p.show);
  assert.ok(proseHighs(p.text).some((l) => l.includes(TJ) && l.includes("rules/test.md")), p.show);
  const b = mkRepo();
  stage(b, { [TJ]: jsBody([]) });
  const q = pc(b, "prose-read");
  assert.strictEqual(q.rc, 0, q.show);
});
caseEnd();

caseBegin("commit-modified-compares-with-first-parent", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("a modified test keeping HEAD's reads passes; one more read blocks with one HIGH", () => {
  const a = mkRepo({ [T]: body([L1]) });
  stage(a, { [T]: body(["echo first", L1]) });
  const same = pc(a, "prose-read");
  assert.strictEqual(same.rc, 0, same.show);
  const b = mkRepo({ [T]: body([L1]) });
  stage(b, { [T]: body([L1, L1B]) });
  const p = pc(b, "prose-read");
  assert.strictEqual(p.rc, 1, p.show);
  assert.strictEqual(proseHighs(p.text).length, 1, p.show);
});
caseEnd();

caseBegin("commit-pool-deleted-source-passes", "hooks/lib/test-gates/move-source-pool/pool.js");
test("reads moved from a source deleted in the same commit pass (sourcePoolOf)", () => {
  const repo = mkRepo({ [SRC]: body([L1, L2]) });
  stage(repo, { [DEST]: body([L1, L2]) }, [SRC]);
  const p = pc(repo, "prose-read");
  assert.strictEqual(p.rc, 0, p.show);
});
caseEnd();

caseBegin("commit-workflow-off-passes-with-notice", "hooks/pre-commit.d/lib/support.js");
test("the session's WORKFLOW_OFF passes with a notice; the same index without the session blocks", () => {
  const sid = newSid();
  F.marker(sid, "workflow-off");
  const repo = mkRepo();
  stage(repo, { [T]: body([L1]) });
  const off = pc(repo, "prose-read", { CLAUDE_CODE_SESSION_ID: sid });
  assert.strictEqual(off.rc, 0, off.show);
  assert.match(off.stderr, /WORKFLOW_OFF/i, off.show);
  assert.strictEqual(pc(repo, "prose-read").rc, 1, "without the session the gate blocks");
});
caseEnd();

caseBegin("commit-worktree-off-does-not-bypass", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("a WORKTREE_OFF marker alone does not bypass the gate", () => {
  const sid = newSid();
  F.marker(sid, "worktree-off");
  const repo = mkRepo();
  stage(repo, { [T]: body([L1]) });
  const p = pc(repo, "prose-read", { CLAUDE_CODE_SESSION_ID: sid });
  assert.strictEqual(p.rc, 1, p.show);
});
caseEnd();

caseBegin("commit-probe-error-warns-and-continues", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("a marker probe error (rc 3: cfgDir without the marker modules) warns and the gate still judges", async () => {
  const repo = mkRepo();
  stage(repo, { [T]: body([L1]) });
  const r = await F.gateInProcess(repo, (ctx) => {
    const real = ctx.cfgDir;
    ctx.cfgDir = DECOY;
    return () => { ctx.cfgDir = real; };
  });
  assert.match(r.text, /^stderr: .*probe/im, `a probe warning: ${r.text}`);
  assert.strictEqual(r.block, true, r.text);
});
caseEnd();

caseBegin("commit-merge-r1-passes-new-file-blocks", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("in a merge a test taken as-is from a parent is not judged; a test new to both parents is", () => {
  const repo = mkRepo();
  const main = git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(repo, "checkout", "-q", "-b", "side");
  stage(repo, { [T]: body([L1]) });
  git(repo, "commit", "-q", "-m", "side");
  git(repo, "checkout", "-q", main);
  stage(repo, { "notes.txt": "n\n" });
  git(repo, "commit", "-q", "-m", "main");
  git(repo, "merge", "-q", "--no-ff", "--no-commit", "side");
  const r1 = pc(repo, "prose-read");
  assert.strictEqual(r1.rc, 0, r1.show);
  writeRel(repo, "tests/bin/n.sh", body([L2]));
  git(repo, "add", "--", "tests/bin/n.sh");
  const p = pc(repo, "prose-read");
  assert.strictEqual(p.rc, 1, p.show);
  const highs = proseHighs(p.text);
  assert.ok(highs.some((l) => l.includes("tests/bin/n.sh")), p.show);
  assert.ok(!highs.some((l) => l.includes(T)), p.show);
});
caseEnd();

caseBegin("commit-out-of-range-passes", "hooks/pre-commit.d/checks/tests-frontmatter.js");
test("a staged tests/lib/ file that reads a prompt is out of range and passes", () => {
  const repo = mkRepo();
  stage(repo, { "tests/lib/extra.sh": body([L1]) });
  const p = pc(repo, "prose-read");
  assert.strictEqual(p.rc, 0, p.show);
});
caseEnd();

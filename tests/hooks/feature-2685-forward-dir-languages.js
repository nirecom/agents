"use strict";
// Tests: hooks/lib/test-gates/language-match/judge.js, hooks/lib/merge-parents.js, hooks/lib/test-gates/language-match/multi-baseline.js
// Tags: TL2, hooks, pre-commit, edit-time, test-language-match, scope:issue-specific
// #2685 S4: the forward language-match judgment over directory tokens (the union of the tracked
// files' languages) and the dispatcher-header inheritance of a new tests/<cat>/<stem>/ fragment:
// header level only, from the dispatcher's HEAD header, also on the merge (multi-baseline) path.
// Runs the real pre-commit gate (and, for the fragment, the edit-time hook) on fixture repos.
// TL3 gap (what this test does NOT catch):
// - a real merge with conflicts whose index holds stage 1-3 entries for the fragment
// - the 79 existing mismatched headers of this repo, judged one by one
// Mitigation: the branch's own pre-commit run over the whole tests/ tree.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2685-fwd-"));
const NEUTRAL = path.join(ROOT, "cwd");
const DECOY = path.join(ROOT, "decoy");
fs.mkdirSync(NEUTRAL);
fs.mkdirSync(DECOY);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const { bashBody, git, writeRel, make } = require("./feature-2502-language-match-gate/common");
const { mkRepo, runHook, runPrecommit } = make({ ROOT, NEUTRAL, gitInit });

// Code beside common.js's bin/foo.{js,py,sh}: a JS-only directory and a mixed sh+js directory.
const CODE = {
  "lib/js-only/a.js": "module.exports = 1;\n",
  "lib/mixed/a.js": "module.exports = 1;\n",
  "lib/mixed/run.sh": "echo run\n",
};
const TAGS = "scope:common";
const CASES = [["a", "bin/foo.sh"], ["b", "bin/bar.sh"]];
const sh = (tests, cases = CASES) => bashBody(TAGS, tests, cases);
const MISMATCH = "code=TEST_LANGUAGE_MISMATCH";

// stage(repo, files) — write and stage the files; the gate's verdict.
function stage(repo, files) {
  for (const [rel, body] of Object.entries(files)) writeRel(repo, rel, body);
  git(repo, "add", "-A");
  const p = runPrecommit(repo);
  return { ...p, show: `precommit rc=${p.rc} output=[${p.text}]` };
}
function passes(p) {
  assert.strictEqual(p.rc, 0, p.show);
  assert.ok(!p.text.includes(MISMATCH), p.show);
}
function blocks(p, rel, target) {
  assert.strictEqual(p.rc, 1, p.show);
  const line = p.text.split(/\r?\n/).find((l) => l.includes(MISMATCH) && l.includes(rel) && l.includes(target));
  assert.ok(line, `a ${MISMATCH} line naming ${rel} and ${target}: ${p.show}`);
}

caseBegin("a-existing-dir-mismatch-header-unchanged", "hooks/lib/test-gates/language-match/judge.js");
test("(a) an existing bash test whose header already names a JS-only dir passes when only a case body changes", () => {
  const rel = "tests/bin/old.sh";
  const head = sh("lib/js-only, bin/foo.sh, bin/bar.sh");
  const repo = mkRepo({ ...CODE, [rel]: head });
  passes(stage(repo, { [rel]: head.replace("echo a\n", "echo a-changed\n") }));
});
caseEnd();

caseBegin("b-fragment-inherits-dispatcher-header", "hooks/lib/test-gates/language-match/judge.js");
test("(b) a new <stem>/ fragment repeating its dispatcher's HEAD header passes at commit and edit time", () => {
  const disp = "tests/bin/disp.sh";
  const frag = "tests/bin/disp/part.sh";
  const hdr = "bin/foo.js, lib/js-only, bin/foo.sh, bin/bar.sh";
  const repo = mkRepo({ ...CODE, [disp]: sh(hdr) });
  passes(stage(repo, { [frag]: sh(hdr) }));
  const hookRepo = mkRepo({ ...CODE, [disp]: sh(hdr) });
  const h = runHook({ tool_name: "Write", cwd: hookRepo, tool_input: { file_path: path.join(hookRepo, ...frag.split("/")), content: sh(hdr) } });
  assert.strictEqual(h.decision, "approve", `hook decision=${h.decision} reason=[${h.reason}] ${h.raw}`);
});
caseEnd();

caseBegin("c-new-mismatched-dir-token-high", "hooks/lib/test-gates/language-match/judge.js");
test("(c) a JS-only dir token newly put into a bash test's header is a mismatch", () => {
  const rel = "tests/bin/old.sh";
  const repo = mkRepo({ ...CODE, [rel]: sh("bin/foo.sh, bin/bar.sh") });
  const p = stage(repo, { [rel]: sh("lib/js-only, bin/foo.sh, bin/bar.sh") });
  blocks(p, rel, "lib/js-only");
  // S4: the HIGH line reports the expanded languages and their joined shapes.
  const line = p.text.split(/\r?\n/).find((l) => l.includes(MISMATCH) && l.includes("lib/js-only"));
  assert.match(line, /^HIGH:.*code language js of lib\/js-only \(new file shape: <name>\.js\)/, p.show);
});
caseEnd();

caseBegin("d-mixed-dir-holding-test-language-passes", "hooks/lib/test-gates/language-match/judge.js");
test("(d) a mixed sh+js dir token passes for a bash test (bash is among its languages)", () => {
  const rel = "tests/bin/old.sh";
  const repo = mkRepo({ ...CODE, [rel]: sh("bin/foo.sh, bin/bar.sh") });
  passes(stage(repo, { [rel]: sh("lib/mixed, bin/foo.sh, bin/bar.sh") }));
});
caseEnd();

caseBegin("inheritance-is-header-only", "hooks/lib/test-gates/language-match/judge.js");
test("a fragment's new case targeting the dispatcher's mismatched dir token is still judged", () => {
  const disp = "tests/bin/disp.sh";
  const frag = "tests/bin/disp/part.sh";
  const hdr = "lib/js-only, bin/foo.sh, bin/bar.sh";
  const repo = mkRepo({ ...CODE, [disp]: sh(hdr) });
  blocks(stage(repo, { [frag]: sh(hdr, [["a", "bin/foo.sh"], ["j", "lib/js-only"]]) }), frag, "lib/js-only");
});
caseEnd();

// #3207: a rename target is matched against its same-commit source (the move-source pool), so
// only a header token the source did not have is judged.
caseBegin("no-dispatcher-judged-whole-rename-matched-to-source", "hooks/lib/test-gates/language-match/judge.js");
test("a fragment without a HEAD dispatcher is judged on every header token; a rename target only on tokens new to it", () => {
  const hdr = "bin/foo.js, bin/foo.sh, bin/bar.sh";
  const lone = "tests/bin/nodisp/part.sh";
  blocks(stage(mkRepo({ ...CODE }), { [lone]: sh(hdr) }), lone, "bin/foo.js");
  const repo = mkRepo({ ...CODE, "tests/bin/old.sh": sh(hdr) });
  git(repo, "mv", "tests/bin/old.sh", "tests/bin/renamed.sh");
  passes(stage(repo, {}));
  blocks(stage(repo, { "tests/bin/renamed.sh": sh(`${hdr}, lib/js-only`) }), "tests/bin/renamed.sh", "lib/js-only");
});
caseEnd();

// During a merge the fragment's parents come from merge-parents (absent from both parents) and
// the judgment from the multi-baseline path; the dispatcher's HEAD header is inherited there too.
caseBegin("merge-fragment-inherits-dispatcher-header", "hooks/lib/merge-parents.js");
test("a new fragment staged during a merge inherits its dispatcher's HEAD header", () => {
  const disp = "tests/bin/disp.sh";
  const frag = "tests/bin/disp/part.sh";
  const hdr = "bin/foo.js, lib/js-only, bin/foo.sh, bin/bar.sh";
  const repo = mkRepo({ ...CODE, [disp]: sh(hdr) });
  const main = git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(repo, "checkout", "-q", "-b", "side");
  writeRel(repo, "docs/side.md", "side\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "side");
  git(repo, "checkout", "-q", main);
  writeRel(repo, "docs/main.md", "main\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "main");
  git(repo, "merge", "-q", "--no-ff", "--no-commit", "side");
  assert.ok(fs.existsSync(path.join(repo, ".git", "MERGE_HEAD")), "the fixture is mid-merge");
  passes(stage(repo, { [frag]: sh(hdr) }));
});
caseEnd();

caseBegin("merge-dispatcher-differs-multi-baseline", "hooks/lib/test-gates/language-match/multi-baseline.js");
test("a dispatcher edited on both merge parents: its fragment inherits the merged HEAD header, a new token is still judged", () => {
  const disp = "tests/bin/disp.sh";
  const frag = "tests/bin/disp/part.sh";
  const hdr = "bin/foo.js, bin/foo.sh, bin/bar.sh";
  const repo = mkRepo({ ...CODE, [disp]: sh(hdr) });
  const main = git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(repo, "checkout", "-q", "-b", "side");
  writeRel(repo, disp, sh(hdr).replace("echo b\n", "echo b-side\n"));
  git(repo, "commit", "-q", "-am", "side");
  git(repo, "checkout", "-q", main);
  writeRel(repo, disp, sh(hdr).replace("echo a\n", "echo a-main\n"));
  git(repo, "commit", "-q", "-am", "main");
  git(repo, "merge", "-q", "--no-ff", "--no-commit", "side");
  passes(stage(repo, { [frag]: sh(hdr) }));
  blocks(stage(repo, { [frag]: sh(`${hdr}, lib/js-only`) }), frag, "lib/js-only");
});
caseEnd();

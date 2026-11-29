"use strict";
// Tests: hooks/lib/test-gates/language-match/dispatcher.js, hooks/lib/test-gates/language-match/check.js
// Tags: TL1, hooks, test-language-match, scope:issue-specific
// #2685 S4 at module level: dispatcherTokens(rel, root) returns the HEAD header tokens of a new
// fragment's dispatcher, and check() hands them to judge only on the single-baseline path with no
// HEAD copy. The real-gate view of the same rule is tests/hooks/feature-2685-forward-dir-languages.js.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2685-disp-"));
const NEUTRAL = path.join(ROOT, "cwd");
fs.mkdirSync(NEUTRAL);
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const CHECKOUT = path.resolve(__dirname, "..", "..");
const LM = path.join(CHECKOUT, "hooks", "lib", "test-gates", "language-match");
const { dispatcherTokens } = require(path.join(LM, "dispatcher"));
const { check } = require(path.join(LM, "check"));
const S = require(path.join(CHECKOUT, "hooks", "lib", "test-gates", "source"));
const { bashBody, git, writeRel, make } = require("./feature-2502-language-match-gate/common");
const { mkRepo } = make({ ROOT, NEUTRAL, gitInit });

const DISP = "tests/bin/disp.sh";
const FRAG = "tests/bin/disp/part.sh";
const HDR = "bin/foo.js, bin/foo.sh, bin/bar.sh";
const sh = (tests) => bashBody("scope:common", tests, [["a", "bin/foo.sh"], ["b", "bin/bar.sh"]]);
const MISMATCH = "code=TEST_LANGUAGE_MISMATCH";
const texts = (r) => r.lines.map((l) => l.text).join("\n");
// verdict(res, target) — "pass" / "mismatch:<target>" / "other", for one readable assertion.
const verdict = (res, target) => {
  if (!res.violation && !res.infra && res.lines.length === 0) return "pass";
  return res.lines.some((l) => l.text.includes(MISMATCH) && l.text.includes(target)) ? `mismatch:${target}` : "other";
};

caseBegin("dispatcher-head-header-tokens", "hooks/lib/test-gates/language-match/dispatcher.js");
test("a fragment inherits its HEAD dispatcher's Tests: tokens; a lone dispatcher counts in any test language", () => {
  const repo = mkRepo({
    [DISP]: sh(HDR),
    "tests/bin/disp-other.sh": sh("bin/foo.py"),
    "tests/bin/disp.txt": "# Tests: bin/foo.py\n",
    "tests/hooks/jdisp.js": "\"use strict\";\n// Tests: bin/foo.js, bin/foo.sh\n// Tags: scope:common\n",
  });
  assert.deepStrictEqual(dispatcherTokens(FRAG, repo), ["bin/foo.js", "bin/foo.sh", "bin/bar.sh"]);
  assert.deepStrictEqual(dispatcherTokens("tests/hooks/jdisp/part.js", repo), ["bin/foo.js", "bin/foo.sh"]);
  assert.deepStrictEqual(dispatcherTokens("tests/hooks/jdisp/part.sh", repo), ["bin/foo.js", "bin/foo.sh"], "with a single dispatcher, its language may differ from the fragment's");
});
caseEnd();

// Two same-stem HEAD dispatchers of different languages; each header holds tokens the other lacks.
const MULTI = {
  "tests/bin/mdisp.sh": sh("bin/foo.sh, bin/bar.sh, bin/foo.py"),
  "tests/bin/mdisp.js": "\"use strict\";\n// Tests: bin/foo.js\n// Tags: scope:common\n",
};

caseBegin("dispatcher-same-language-wins", "hooks/lib/test-gates/language-match/dispatcher.js");
test("with dispatchers of several languages, a fragment inherits only its own language's", () => {
  const repo = mkRepo(MULTI);
  assert.deepStrictEqual(dispatcherTokens("tests/bin/mdisp/part.js", repo), ["bin/foo.js"], "the js fragment takes no bash token");
  assert.deepStrictEqual(dispatcherTokens("tests/bin/mdisp/part.sh", repo), ["bin/foo.sh", "bin/bar.sh", "bin/foo.py"], "the bash fragment takes no js token");
});
caseEnd();

caseBegin("dispatcher-several-other-languages-give-nothing", "hooks/lib/test-gates/language-match/dispatcher.js");
test("no dispatcher in the fragment's language and several in others inherit nothing", () => {
  const repo = mkRepo(MULTI);
  const cases = {
    "tests/bin/mdisp/test_part.py": "a pytest fragment",
    "tests/bin/mdisp/part.Tests.ps1": "a pester fragment",
    "tests/bin/mdisp/part.txt": "a fragment no registry entry matches",
  };
  for (const [rel, why] of Object.entries(cases)) assert.deepStrictEqual(dispatcherTokens(rel, repo), [], `${rel}: ${why}`);
});
caseEnd();

caseBegin("dispatcher-nothing-inherited", "hooks/lib/test-gates/language-match/dispatcher.js");
test("no HEAD dispatcher, a non-fragment path, a header-less dispatcher or no repo inherit nothing", () => {
  const repo = mkRepo({ "tests/bin/bare.sh": "#!/usr/bin/env bash\necho bare\n" });
  writeRel(repo, "tests/bin/fresh.sh", sh(HDR));
  writeRel(repo, "tests/bin/staged.sh", sh(HDR));
  git(repo, "add", "--", "tests/bin/staged.sh");
  const cases = {
    "tests/bin/fresh/part.sh": "dispatcher only in the working tree",
    "tests/bin/staged/part.sh": "dispatcher only in the index",
    "tests/bin/bare/part.sh": "dispatcher without a Tests: header",
    "tests/bin/disp.sh": "a top-level file is no fragment",
    "bin/x/y/z.sh": "outside tests/",
  };
  for (const [rel, why] of Object.entries(cases)) assert.deepStrictEqual(dispatcherTokens(rel, repo), [], `${rel}: ${why}`);
  const notRepo = path.join(ROOT, "not-a-repo");
  fs.mkdirSync(notRepo, { recursive: true });
  assert.deepStrictEqual(dispatcherTokens(FRAG, notRepo), [], "git cannot answer");
});
caseEnd();

caseBegin("dispatcher-head-wins-over-edits", "hooks/lib/test-gates/language-match/dispatcher.js");
test("a dispatcher rewritten in the working tree and the index still yields its HEAD header", () => {
  const repo = mkRepo({ [DISP]: sh(HDR) });
  writeRel(repo, DISP, sh("bin/foo.py"));
  git(repo, "add", "--", DISP);
  writeRel(repo, DISP, sh("lib/elsewhere.js"));
  assert.deepStrictEqual(dispatcherTokens(FRAG, repo), ["bin/foo.js", "bin/foo.sh", "bin/bar.sh"]);
});
caseEnd();

caseBegin("check-inherited-token-passes-new-token-judged", "hooks/lib/test-gates/language-match/check.js");
test("check: an inherited token is no mismatch; a token the dispatcher lacks still is", () => {
  const repo = mkRepo({ [DISP]: sh(HDR) });
  const same = check(S.mem(FRAG, sh(HDR)), FRAG, null, { root: repo });
  assert.strictEqual(verdict(same, "bin/foo.js"), "pass", texts(same));
  const extra = check(S.mem(FRAG, sh(`${HDR}, lib/new.js`)), FRAG, null, { root: repo });
  assert.strictEqual(verdict(extra, "lib/new.js"), "mismatch:lib/new.js", texts(extra));
  assert.ok(!texts(extra).includes("of bin/foo.js "), `the inherited token is not reported: ${texts(extra)}`);
  const lone = check(S.mem("tests/bin/lone/part.sh", sh(HDR)), "tests/bin/lone/part.sh", null, { root: repo });
  assert.strictEqual(verdict(lone, "bin/foo.js"), "mismatch:bin/foo.js", texts(lone));
});
caseEnd();

caseBegin("check-other-language-dispatcher-token-judged", "hooks/lib/test-gates/language-match/check.js");
test("check: a same-language dispatcher's token passes; a token only another-language dispatcher holds is a mismatch", () => {
  const repo = mkRepo(MULTI);
  const frag = "tests/bin/mdisp/part.sh";
  const own = check(S.mem(frag, sh("bin/foo.sh, bin/bar.sh, bin/foo.py")), frag, null, { root: repo });
  assert.strictEqual(verdict(own, "bin/foo.py"), "pass", `bin/foo.py comes from the bash dispatcher: ${texts(own)}`);
  const other = check(S.mem(frag, sh("bin/foo.sh, bin/bar.sh, bin/foo.js")), frag, null, { root: repo });
  assert.strictEqual(verdict(other, "bin/foo.js"), "mismatch:bin/foo.js", `the js dispatcher's token is not inherited: ${texts(other)}`);
});
caseEnd();

caseBegin("check-baseline-shapes", "hooks/lib/test-gates/language-match/check.js");
test("check: [] inherits like null; a HEAD copy or two merge baselines are judged without the dispatcher", () => {
  const repo = mkRepo({ [DISP]: sh(HDR) });
  const work = S.mem(FRAG, sh(HDR));
  const without = S.mem(FRAG, sh("bin/foo.sh, bin/bar.sh"));
  assert.strictEqual(verdict(check(work, FRAG, [], { root: repo }), "bin/foo.js"), "pass", "an empty array is the single path with no HEAD copy");
  const headOnly = check(work, FRAG, without, { root: repo });
  assert.strictEqual(verdict(headOnly, "bin/foo.js"), "mismatch:bin/foo.js", `a HEAD copy replaces the inheritance: ${texts(headOnly)}`);
  const oneElem = check(work, FRAG, [without], { root: repo });
  assert.strictEqual(verdict(oneElem, "bin/foo.js"), "mismatch:bin/foo.js", `[h] is the single path with h: ${texts(oneElem)}`);
  const merged = check(work, FRAG, [work, work], { root: repo, base: null });
  assert.strictEqual(verdict(merged, "bin/foo.js"), "pass", `both parents hold the token: ${texts(merged)}`);
  const neither = check(work, FRAG, [without, without], { root: repo, base: null });
  assert.strictEqual(verdict(neither, "bin/foo.js"), "mismatch:bin/foo.js", `the merge path never reads the dispatcher: ${texts(neither)}`);
});
caseEnd();

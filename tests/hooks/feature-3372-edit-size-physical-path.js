#!/usr/bin/env node
// tests/hooks/feature-3372-edit-size-physical-path.js
// Tests: hooks/block-post-edit-size/file-size.js, hooks/lib/size-classify.js
// Tags: scope:issue-specific, size-limits, hook, pre-tool-use, block, fail-open, path-spelling, symlink, layer:TL2
// TL3 gap (what this test does NOT catch):
// - the real Claude Code host sending cwd and file_path in different spellings (macOS /var vs /private/var)
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.
"use strict";
// #3372: cwd and file_path may spell one place differently. A directory symlink made here gives the
// second spelling, so the cases do not depend on the macOS temp directory. The hook must judge the
// physical place after a lexical miss, and must not take in files that are truly outside.

const fs = require("fs");
const path = require("path");
const { after, test } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");

const restore = isolate();
const savedCwd = process.cwd();
const H = require("./feature-2631-edit-size-hook/fixture");
const { F } = H;
const C = H.setup();
process.chdir(C.work);
after(() => {
  process.chdir(savedCwd);
  restore();
});
const HARD = 500;

// symlink(target, link, type) -> "" or the reason the OS gave for refusing; any other error throws.
function symlink(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return "";
  } catch (e) {
    if (["EPERM", "EACCES", "ENOSYS", "ENOTSUP"].includes(e.code)) return `the OS refuses to create symlinks (${e.code})`;
    throw e;
  }
}

const REAL = fs.realpathSync.native(C.work);
const LINK = path.join(REAL, "alias");
const noDirLink = symlink(REAL, LINK, "junction");
const real = (...parts) => path.join(REAL, ...parts);
const link = (...parts) => path.join(LINK, ...parts);
fs.mkdirSync(real("outside"));
const noFileLink = noDirLink || symlink(real("outside", "probe.js"), real("outside", "probe-link.js"), "file");

const GROW = { old_string: "const a1 = 1;\n", new_string: "const a1 = 1;\nconst extra = 0;\n" };
const edit = (file, cwd, change) => H.hook("Edit", Object.assign({ file_path: file }, change || GROW), { cwd });
const write = (file, cwd, lines) => H.hook("Write", { file_path: file, content: F.codeLines(lines) }, { cwd });
// spelled(name, skip, fn) — one case; fn runs under the failure tally of the shared fixture.
const spelled = (name, skip, fn) => test(name, { skip: skip || false }, () => noNewFailures(F.failureCount, () => F.run(name, fn)));

caseBegin("P1-cwd-link-file-real", "hooks/block-post-edit-size/file-size.js");
spelled("P1", noDirLink, () => {
  H.put(real("repo", "p1", "a.js"), F.codeLines(HARD));
  H.blocks("cwd via the link, file via the real path: HARD -> HARD+1 blocks", edit(real("repo", "p1", "a.js"), link("repo")), ["a.js", "501", "(code;"]);
});
caseEnd();

caseBegin("P2-cwd-real-file-link", "hooks/block-post-edit-size/file-size.js");
spelled("P2", noDirLink, () => {
  H.put(real("repo", "p2", "a.js"), F.codeLines(HARD));
  H.blocks("cwd via the real path, file via the link: HARD -> HARD+1 blocks", edit(link("repo", "p2", "a.js"), real("repo")), ["a.js", "501", "(code;"]);
});
caseEnd();

caseBegin("P3-new-file-under-missing-parents", "hooks/block-post-edit-size/file-size.js");
spelled("P3", noDirLink, () => {
  H.blocks("cwd link, file real: a new HARD+1 file under missing parents blocks", write(real("repo", "p3", "x", "y", "new.js"), link("repo"), HARD + 1), ["new.js", "501", "(code;"]);
  H.blocks("cwd real, file link: a new HARD+1 file under missing parents blocks", write(link("repo", "p3", "x", "y", "new.js"), real("repo"), HARD + 1), ["new.js", "501", "(code;"]);
  F.check("fixture premise: the parents were never created", !fs.existsSync(real("repo", "p3")), real("repo", "p3"));
});
caseEnd();

// The plans dir sits outside the repo, so only the plan comparison can give these files a kind.
caseBegin("P4-plan-artifact-spelled-differently", "hooks/lib/size-classify.js");
spelled("P4", noDirLink, () => {
  const plans = path.basename(process.env.WORKFLOW_PLANS_DIR);
  for (const stage of ["intent", "outline", "detail"]) {
    const hard = F.EXPECTED[stage][1];
    const leaf = `${C.sid}-${stage}.md`;
    const w = (file, plansDir) => H.hook("Write", { file_path: file, content: F.proseLines(hard + 1) }, { cwd: real("repo"), plansDir });
    const needles = [leaf, String(hard + 1), `(${stage};`];
    H.blocks(`${stage}: plans dir via the link, file real: HARD+1 blocks as ${stage}`, w(real(plans, leaf), link(plans)), needles);
    H.blocks(`${stage}: plans dir real, file via the link: HARD+1 blocks as ${stage}`, w(link(plans, leaf), real(plans)), needles);
  }
});
caseEnd();

// A symlink is judged by where it sits: resolving the file itself would move it out of the repo.
caseBegin("P5-symlink-in-repo-pointing-outside", "hooks/lib/size-classify.js");
spelled("P5", noFileLink, () => {
  H.put(real("outside", "p5-target.js"), F.codeLines(HARD));
  fs.mkdirSync(real("repo", "p5"));
  fs.symlinkSync(real("outside", "p5-target.js"), real("repo", "p5", "ln.js"), "file");
  const at = ["repo", "p5", "ln.js"];
  H.blocks("matching spelling (both real) blocks", edit(real(...at), real("repo")), ["ln.js", "501"]);
  H.blocks("matching spelling (both via the link) blocks", edit(link(...at), link("repo")), ["ln.js", "501"]);
  H.blocks("cwd link, file real blocks", edit(real(...at), link("repo")), ["ln.js", "501"]);
  H.blocks("cwd real, file link blocks", edit(link(...at), real("repo")), ["ln.js", "501"]);
  fs.symlinkSync(real("outside"), real("repo", "p5", "dir"), "junction");
  H.blocks("matching spelling through a directory symlink blocks", write(real("repo", "p5", "dir", "new.js"), real("repo"), HARD + 1), ["new.js", "501"]);
});
caseEnd();

caseBegin("P6-truly-outside-the-repo", "hooks/block-post-edit-size/file-size.js");
spelled("P6", noDirLink, () => {
  for (const dir of ["outside", "repo-sibling"]) {
    H.approves(`${dir}: cwd link, file real approves`, write(real(dir, "p6.js"), link("repo"), HARD + 1));
    H.approves(`${dir}: cwd real, file link approves`, write(link(dir, "p6.js"), real("repo"), HARD + 1));
  }
  H.blocks("control: the same write inside the repo blocks", write(real("repo", "p6.js"), link("repo"), HARD + 1), ["p6.js"]);
});
caseEnd();

caseBegin("P7-unresolvable-parent", "hooks/block-post-edit-size/file-size.js");
spelled("P7", noDirLink, () => {
  fs.symlinkSync(real("loop-b"), real("loop-a"), "junction");
  fs.symlinkSync(real("loop-a"), real("loop-b"), "junction");
  const looped = real("loop-a", "x.js");
  H.approves("a parent inside a symlink loop approves", write(looped, link("repo"), HARD + 1));
  // The hook turns a crash into an approve too; a second, judged target tells the two apart.
  const big = H.put(real("repo", "p7", "big.js"), F.codeLines(HARD));
  const edits = [Object.assign({ file_path: looped }, GROW), Object.assign({ file_path: big }, GROW)];
  H.blocks("the looped target does not stop the check of another target", H.hook("MultiEdit", { file_path: big, edits }, { cwd: real("repo") }), ["big.js", "501"]);
});
caseEnd();

caseBegin("P8-under-the-limit", "hooks/block-post-edit-size/file-size.js");
spelled("P8", noDirLink, () => {
  H.put(real("repo", "p8", "a.js"), F.codeLines(10));
  H.silent("cwd link, file real: a small Edit approves without advice", edit(real("repo", "p8", "a.js"), link("repo")));
  H.silent("cwd real, file link: a small Edit approves without advice", edit(link("repo", "p8", "a.js"), real("repo")));
  H.approves("cwd link, file real: a new file at exactly HARD approves", write(real("repo", "p8", "hard.js"), link("repo"), HARD));
});
caseEnd();

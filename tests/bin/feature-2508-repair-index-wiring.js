"use strict";
// Tests: bin/vscode-cc-repair/index.js
// Tags: TL2, bin, vscode, prune, wiring, scope:issue-specific
// #2508: index.js is dispatch and re-export only. Each export is the sibling module's own
// function (planGroups newly included); run as the entry point it hands argv to cli.main and
// exits with its return code; required as a module it runs nothing.
// TL3 gap: the real VS Code extension bundle (fixture-approximated).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restoreIsolation = isolate();
const X = require("../lib/vscode-cc-repair-fixture");
after(() => {
  restoreIsolation();
  X.cleanup();
});

const DIR = path.join(__dirname, "..", "..", "bin", "vscode-cc-repair");
const PATCH_KEYS = ["classify", "classifyValue", "resolveRoots", "listExtensionDirs", "CANDIDATE_ROOTS", "EXTENSION_DIR_PATTERN"];
const PRUNE_KEYS = ["classifySessionFile", "verifyCounterpart", "isOwnTitleRecord", "planPrune", "planPruneRoots", "planGroups",
  "executePrunePlan", "pruneRoots", "resolvePruneRoots", "listSessionFiles", "SESSION_FILE_PATTERN", "DEFAULT_PROJECTS_ROOTS"];

caseBegin("exports-are-the-sibling-modules-own-members", "bin/vscode-cc-repair/index.js");
test("exports-are-the-sibling-modules-own-members", () => {
  const index = require(path.join(DIR, "index.js"));
  const patch = require(path.join(DIR, "patch"));
  const prune = require(path.join(DIR, "prune"));
  assert.deepStrictEqual(Object.keys(index).sort(), PATCH_KEYS.concat(PRUNE_KEYS).sort(), "the export surface is exactly the patch and prune members");
  for (const k of PATCH_KEYS) {
    assert.notStrictEqual(patch[k], undefined, `patch.${k} exists`);
    assert.strictEqual(index[k], patch[k], `index.${k} is patch.${k}`);
  }
  for (const k of PRUNE_KEYS) {
    assert.notStrictEqual(prune[k], undefined, `prune.${k} exists`);
    assert.strictEqual(index[k], prune[k], `index.${k} is prune.${k}`);
  }
  assert.strictEqual(typeof index.planGroups, "function", "planGroups is re-exported as a function");
});
caseEnd();

caseBegin("entry-point-runs-cli-main-and-exits-with-its-code", "bin/vscode-cc-repair/index.js");
test("entry-point-runs-cli-main-and-exits-with-its-code", () => {
  const env = X.mkEnv("wire-ok", X.BODY_FALSY);
  const ok = X.run(env, []);
  assert.strictEqual(ok.code, 0, `a plain patch run exits 0: ${ok.err}`);
  assert.match(fs.readFileSync(path.join(env.ext, X.EXT_DIR, "extension.js"), "utf8"), /includeWorktrees:!0/, "cli.main patched the bundle");
  const bad = X.run(X.mkEnv("wire-bad", X.BODY_FALSY), ["--prune-incremental"]);
  assert.strictEqual(bad.code, 2, `cli.main's usage-error return 2 becomes the exit code: ${bad.err}`);
});
caseEnd();

caseBegin("require-as-module-runs-nothing", "bin/vscode-cc-repair/index.js");
test("require-as-module-runs-nothing", () => {
  const env = X.mkEnv("wire-require", X.BODY_FALSY);
  const p = path.join(env.ext, X.EXT_DIR, "extension.js");
  const before = fs.readFileSync(p, "utf8");
  const saved = process.argv;
  process.argv = [process.execPath, path.join(DIR, "index.js"), "--extensions-dir", env.ext];
  try {
    delete require.cache[require.resolve(path.join(DIR, "index.js"))];
    require(path.join(DIR, "index.js"));
  } finally {
    process.argv = saved;
  }
  assert.strictEqual(fs.readFileSync(p, "utf8"), before, "requiring index.js leaves the bundle untouched (main is not called)");
});
caseEnd();

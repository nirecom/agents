"use strict";
// Tests: hooks/lib/path-normalize.js, hooks/enforce-worktree/git-repo-detection.js
// Tags: fix-1840, enforce-worktree, path-normalize, msys-mount, TL1, scope:common
// TL3 gap: no live Git Bash session hands these strings to a hook; the classifier is called
// in-process with the strings Git Bash would pass verbatim.
//
// #1840: on win32 a POSIX absolute path other than /<drive>/... (an MSYS mount such as /tmp/x)
// cannot be turned into a Windows path by the hook, so it must be classified "unnormalizable"
// instead of being resolved to C:\tmp\x. Drive-letter forms are "normalized"; everything the hook
// can already place as-is is "native". Off win32 every value is native.

const assert = require("node:assert/strict");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
after(() => restore());

const MOD = "hooks/lib/path-normalize.js";
const WIN = process.platform === "win32";
const NOT_WIN_SKIP = "classifyPathNotation has no platform parameter; the win32 table runs only on win32";
const WIN_SKIP = "classifyPathNotation has no platform parameter; the non-win32 table runs only off win32";

// [input, kind, path] — path is the expected .path (the native form for "normalized").
const WIN32_TABLE = [
  ["/c", "normalized", "C:\\"],
  ["/c/", "normalized", "C:\\"],
  ["/c/x", "normalized", "C:\\x"],
  ["/d/git/repo/file.txt", "normalized", "D:\\git\\repo\\file.txt"],
  ["C:/x", "normalized", "C:\\x"],
  ["C:/Users/a/b", "normalized", "C:\\Users\\a\\b"],
  ["C:\\x", "native", "C:\\x"],
  ["\\\\server\\share\\x", "native", "\\\\server\\share\\x"],
  ["//server/share/x", "native", "//server/share/x"],
  ["rel/x", "native", "rel/x"],
  ["./x", "native", "./x"],
  ["~/x", "native", "~/x"],
  ["$HOME/x", "native", "$HOME/x"],
  ["/tmp/x", "unnormalizable"],
  ["/usr/x", "unnormalizable"],
  ["/dev/null", "unnormalizable"],
  ["/tmp", "unnormalizable"],
  ["", "unnormalizable"],
];
const NON_STRING = [undefined, null, 42, {}, ["/c/x"]];

caseBegin("classify-path-notation-win32-table", "hooks/lib/path-normalize.js");
test("classify-path-notation-win32-table", { skip: WIN ? false : NOT_WIN_SKIP }, () => {
  const classify = F.need(MOD, "classifyPathNotation");
  for (const [input, kind, p] of WIN32_TABLE) {
    const r = classify(input);
    assert.equal(r && r.kind, kind, `kind of ${JSON.stringify(input)}`);
    if (p !== undefined) assert.equal(r.path, p, `path of ${JSON.stringify(input)}`);
  }
  for (const v of NON_STRING) {
    assert.equal(classify(v).kind, "unnormalizable", `non-string ${JSON.stringify(v)}`);
  }
});
caseEnd();

caseBegin("classify-path-notation-non-win32-always-native", "hooks/lib/path-normalize.js");
test("classify-path-notation-non-win32-always-native", { skip: WIN ? WIN_SKIP : false }, () => {
  const classify = F.need(MOD, "classifyPathNotation");
  for (const input of ["/tmp/x", "/c/x", "/dev/null", "C:/x", "rel/x", "/usr/x"]) {
    const r = classify(input);
    assert.equal(r.kind, "native", `kind of ${input}`);
    assert.equal(r.path, input, `path of ${input}`);
  }
});
caseEnd();

caseBegin("to-native-or-null-maps-the-classification", "hooks/lib/path-normalize.js");
test("to-native-or-null-maps-the-classification", () => {
  const toNativeOrNull = F.need(MOD, "toNativeOrNull");
  if (WIN) {
    assert.equal(toNativeOrNull("/c/x"), "C:\\x", "normalized: the native form");
    assert.equal(toNativeOrNull("C:/x"), "C:\\x", "normalized: separators flipped");
    assert.equal(toNativeOrNull("C:\\x"), "C:\\x", "native: unchanged");
    assert.equal(toNativeOrNull("rel/x"), "rel/x", "relative: unchanged");
    assert.equal(toNativeOrNull("/tmp/x"), null, "unnormalizable: null");
    assert.equal(toNativeOrNull("/dev/null"), null, "device sink is still unnormalizable notation");
    assert.equal(toNativeOrNull(""), null, "empty: null");
    assert.equal(toNativeOrNull(undefined), null, "non-string: null");
  } else {
    assert.equal(toNativeOrNull("/tmp/x"), "/tmp/x", "non-win32: unchanged");
    assert.equal(toNativeOrNull("/c/x"), "/c/x", "non-win32: unchanged");
  }
});
caseEnd();

caseBegin("is-device-sink-exact-device-names-only", "hooks/lib/path-normalize.js");
test("is-device-sink-exact-device-names-only", () => {
  const isDeviceSink = F.need(MOD, "isDeviceSink");
  for (const p of ["/dev/null", "/dev/stdout", "/dev/stderr", "/dev/tty", "/dev/fd/3"]) {
    assert.equal(isDeviceSink(p), true, p);
  }
  for (const p of ["/dev/sda", "/dev/nullx", "/tmp/dev/null", "dev/null", "", undefined]) {
    assert.equal(isDeviceSink(p), false, String(p));
  }
});
caseEnd();

// A consumer of the classification: on win32 isMainCheckout answers null for an MSYS mount
// spelling without starting git (feature-885 G4 keeps its spawn-error -> false row on a native path).
// git-repo-detection.js destructures spawnSync from limited-child-process at load time, so the stub
// goes in before a fresh require; a native-path control proves the stub sees real spawns.
caseBegin("is-main-checkout-mount-notation-is-null-without-spawn", "hooks/enforce-worktree/git-repo-detection.js");
test("is-main-checkout-mount-notation-is-null-without-spawn", { skip: WIN ? false : NOT_WIN_SKIP }, () => {
  const lcpPath = require.resolve(F.rel("hooks/lib/limited-child-process.js"));
  const detPath = require.resolve(F.rel("hooks/enforce-worktree/git-repo-detection.js"));
  const lcp = require(lcpPath);
  const orig = lcp.spawnSync;
  let spawns = 0;
  lcp.spawnSync = function counted() { spawns += 1; return { status: 1, stdout: "", stderr: "", error: undefined }; };
  delete require.cache[detPath];
  try {
    const { isMainCheckout } = require(detPath);
    for (const p of ["/nonexistent/path/zzz", "/tmp/x"]) assert.equal(isMainCheckout(p), null, p);
    assert.equal(spawns, 0, "no process started for a mount spelling");
    assert.equal(isMainCheckout(require("node:os").tmpdir()), null, "native control: stubbed non-zero status");
    assert.ok(spawns > 0, `native control must reach the stubbed spawnSync (spawns=${spawns})`);
  } finally {
    lcp.spawnSync = orig;
    delete require.cache[detPath];
  }
});
caseEnd();

// Regression: normalizeCwd keeps today's answers (the plan leaves it unchanged).
caseBegin("normalize-cwd-unchanged", "hooks/lib/path-normalize.js");
test("normalize-cwd-unchanged", () => {
  const { normalizeCwd } = require(F.rel(MOD));
  assert.equal(normalizeCwd(undefined), undefined);
  assert.equal(normalizeCwd(""), undefined);
  assert.equal(normalizeCwd(42), undefined);
  if (WIN) {
    assert.equal(normalizeCwd("/c/git/x"), "C:\\git\\x");
    assert.equal(normalizeCwd("C:/git/x"), "C:\\git\\x");
    assert.equal(normalizeCwd("C:\\git\\x"), "C:\\git\\x");
    assert.equal(normalizeCwd("/tmp/x"), "/tmp/x", "a mount path passes through unchanged");
    assert.equal(normalizeCwd("/c"), "/c", "a bare drive is not converted today");
  } else {
    assert.equal(normalizeCwd("/c/git/x"), "/c/git/x");
    assert.equal(normalizeCwd("/tmp/x"), "/tmp/x");
  }
});
caseEnd();

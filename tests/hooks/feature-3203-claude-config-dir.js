"use strict";
// Tests: hooks/lib/claude-config-dir.js, hooks/lib/turn-generation.js
// Tags: TL1, scope:issue-specific, issue-3203, issue-3026, claude-config-dir, transcript
// #3203 decision 9: claudeConfigDir() owns the Claude config dir: a non-empty CLAUDE_CONFIG_DIR
// through toWindowsPath, else os.homedir()/.claude. turn-generation's transcript root uses it, so the
// two can never disagree; that is shown by stubbing claudeConfigDir (require.cache) under a fresh load.
// Every case sets and restores CLAUDE_CONFIG_DIR itself.
// TL2/TL3 gap: a real Claude Code process started with CLAUDE_CONFIG_DIR is not exercised.
const { caseBegin, caseEnd } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const CCD = path.join(ROOT, "hooks", "lib", "claude-config-dir.js");
const TG = path.join(ROOT, "hooks", "lib", "turn-generation.js");
const { toWindowsPath } = require(path.join(ROOT, "hooks", "lib", "branch-diff"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "f3203-ccd-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// withEnv(value, fn) — fn runs with CLAUDE_CONFIG_DIR = value (undefined unsets it), then restores it.
function withEnv(value, fn) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  if (value === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = value;
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}
const ccd = () => require(CCD).claudeConfigDir();
const fold = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
// freshTurnGeneration(stubDir) -> turn-generation loaded anew; with stubDir, claudeConfigDir() returns it.
function freshTurnGeneration(stubDir) {
  const saved = require.cache[CCD];
  delete require.cache[TG];
  if (stubDir !== undefined) {
    require.cache[CCD] = { id: CCD, filename: CCD, loaded: true, exports: { claudeConfigDir: () => stubDir } };
  }
  try { return require(TG); } finally {
    delete require.cache[TG];
    if (saved) require.cache[CCD] = saved; else delete require.cache[CCD];
  }
}

caseBegin("claude-config-dir-env-and-default", "hooks/lib/claude-config-dir.js");
test("claude-config-dir-uses-a-non-empty-env-through-toWindowsPath", () => {
  for (const v of [path.join(tmp, "cfg"), "/c/Users/someone/.claude-alt"]) {
    withEnv(v, () => assert.strictEqual(ccd(), toWindowsPath(v), `CLAUDE_CONFIG_DIR=${v}`));
  }
});
test("claude-config-dir-falls-back-to-home-dot-claude-when-empty-or-unset", () => {
  const want = path.join(os.homedir(), ".claude");
  withEnv("", () => assert.strictEqual(ccd(), want, "empty CLAUDE_CONFIG_DIR"));
  withEnv(undefined, () => assert.strictEqual(ccd(), want, "unset CLAUDE_CONFIG_DIR"));
});
caseEnd();

caseBegin("turn-generation-transcript-root-uses-claude-config-dir", "hooks/lib/turn-generation.js");
test("turn-generation-trusts-transcripts-under-the-claude-config-dir-both-branches", () => {
  const cfg = path.join(tmp, "cfg-real");
  withEnv(cfg, () => {
    const T = freshTurnGeneration();
    assert.strictEqual(T.isTrustedTranscriptPath(path.join(cfg, "projects", "p", "s.jsonl")), true, "env branch");
    assert.strictEqual(T.isTrustedTranscriptPath(path.join(os.homedir(), ".claude", "projects", "p", "s.jsonl")), fold(cfg) === fold(path.join(os.homedir(), ".claude")), "env branch: home is not the root");
  });
  withEnv("", () => {
    const T = freshTurnGeneration();
    assert.strictEqual(T.isTrustedTranscriptPath(path.join(os.homedir(), ".claude", "projects", "p", "s.jsonl")), true, "default branch");
    assert.strictEqual(T.isTrustedTranscriptPath(path.join(cfg, "projects", "p", "s.jsonl")), false, "default branch: the unused env dir is not the root");
  });
});
test("turn-generation-takes-its-root-from-claudeConfigDir-not-its-own-env-read", () => {
  const stub = path.join(tmp, "stubbed-config");
  const other = path.join(tmp, "env-config");
  for (const env of [other, ""]) {
    withEnv(env, () => {
      const T = freshTurnGeneration(stub);
      assert.strictEqual(T.isTrustedTranscriptPath(path.join(stub, "projects", "p", "s.jsonl")), true, `CLAUDE_CONFIG_DIR=${JSON.stringify(env)}: the claudeConfigDir() root is trusted`);
      const envRoot = env || path.join(os.homedir(), ".claude");
      assert.strictEqual(T.isTrustedTranscriptPath(path.join(envRoot, "projects", "p", "s.jsonl")), false, `CLAUDE_CONFIG_DIR=${JSON.stringify(env)}: the env root is not read directly`);
    });
  }
});
caseEnd();

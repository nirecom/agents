#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-gate/commit-scope.js
// Tags: TL2, workflow-gate, commit-scope, path-normalization, windows, scope:issue-specific
// A commit named as `git -C /c/...` (the Git Bash spelling) must reach the unstaged-changes check of
// the real hook: an unopenable repoDir makes that check fail open on Windows.
// TL3 gap: the hook gets a hand-built payload; a real `claude -p` Bash call and its settings.json
// wiring are not run, because the defect sits after the payload is parsed.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate } = require("../lib/harness");

const restore = isolate();
const { buildSessionState } = require("../lib/session-state-fixture");
const G = require("../lib/glossary-check-fixture");

const UNSTAGED_REASON = "tracked-file modifications were not staged";
const NEUTRAL = fs.mkdtempSync(path.join(os.tmpdir(), "fix-3113-neutral-"));
const made = [NEUTRAL];
after(() => {
  made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  restore();
});

// Only the drive part changes: `cygpath -u` would turn the temp dir into /tmp/..., another path class.
function msysForm(dir) {
  if (process.platform !== "win32") return dir;
  const out = dir.replace(/^([A-Za-z]):\//, (_, drive) => `/${drive.toLowerCase()}/`);
  assert.match(out, /^\/[a-z]\//, `not a drive path: ${dir}`);
  return out;
}

// gate({ tag, unstaged, spell }) -> the real hook's decision for `git -C <spell(repo)> commit` in a
// session that owes no other step, with one code file staged and README.md edited when `unstaged`.
function gate({ tag, unstaged, spell }) {
  const repo = G.mkRepo(tag);
  made.push(repo);
  const sid = G.newSid(tag);
  G.stageFile(repo, G.TARGET.review_security, G.targetBody("review_security", G.TERM));
  fs.writeFileSync(G.statePath(sid), JSON.stringify(buildSessionState({ sid, cwd: repo })));
  for (const step of G.RS_STEPS) {
    const recorded = G.drift(sid, step, repo);
    assert.equal(recorded.code, 0, `glossary record ${step}: ${recorded.err}`);
  }
  if (unstaged) G.writeFile(repo, "README.md", "# Fixture, edited\n");
  assert.equal(G.git(repo, ["diff", "--name-only"]).stdout.trim(), unstaged ? "README.md" : "");

  const run = G.runNode("hooks/workflow-gate.js", [], {
    cwd: NEUTRAL,
    env: { CLAUDE_PROJECT_DIR: NEUTRAL, CLAUDE_TRANSCRIPT_BASE_DIR: NEUTRAL },
    input: JSON.stringify({
      session_id: sid, cwd: NEUTRAL, tool_name: "Bash",
      tool_input: { command: `git -C ${spell(repo)} commit -m x` },
    }),
  });
  assert.equal(run.code, 0, run.err);
  return { ...JSON.parse(run.out), detail: `stdout: ${run.out}stderr: ${run.err}` };
}

function assertUnstagedBlock(got) {
  assert.equal(got.decision, "block", got.detail);
  assert.ok(got.reason.includes(UNSTAGED_REASON), got.detail);
  assert.match(got.reason, /^ {2}README\.md$/m, got.detail);
}

test("msys-path-commit-with-unstaged-change-is-blocked", () => {
  assertUnstagedBlock(gate({ tag: "msys-dirty", unstaged: true, spell: msysForm }));
});

test("drive-path-commit-with-unstaged-change-is-blocked", () => {
  assertUnstagedBlock(gate({ tag: "drive-dirty", unstaged: true, spell: (dir) => dir }));
});

test("msys-path-commit-without-unstaged-change-is-approved", () => {
  const got = gate({ tag: "msys-clean", unstaged: false, spell: msysForm });
  assert.equal(got.decision, "approve", got.detail);
});

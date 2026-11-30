"use strict";
// Tests: hooks/pre-bash-repo-ignore.js, hooks/lib/repo-ignore/command-repos.js, settings.json
// Tags: feature-3166, pretooluse, backstop, git-C, command-ir, fail-open, exclude, no-git-spawn, scope:issue-specific, TL2, pwsh-not-required, TL3, claude-e2e, test-lang-exception:e2e
// TL3 gap: the TL3 case runs a real `claude -p` with project-only settings; the deployed
// ~/.claude/settings.json wiring and the user's other hooks are not exercised.
//
// #3166: before a Bash command runs, every repo it can touch (the cwd and each `git -C` target,
// folded the way git folds them) gets the in-repo worktree base registered. The hook never blocks.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate, tl3Enabled } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166pb-");
const HOME = path.join(SB, "home");
const CONF = path.join(SB, "conf");
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(CONF, { recursive: true });
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const HOOK = F.rel("hooks/pre-bash-repo-ignore.js");
const MOD = "hooks/lib/repo-ignore/command-repos.js";
const fwd = (p) => p.replace(/\\/g, "/");
const WS = path.join(SB, "ws");
fs.mkdirSync(WS, { recursive: true });
const ABS = path.join(SB, "abs-target");

const excludeFile = (main) => path.join(main, ".git", "info", "exclude");
const registered = (main) => fs.existsSync(excludeFile(main)) &&
  fs.readFileSync(excludeFile(main), "utf8").split(/\r?\n/).some((l) => l.trim() === ".claude/worktrees/");

// Each row: the dirs the result must contain and must not contain (cwd = WS).
const CASES = [
  { name: "plain-C", input: "git -C sib add -A", want: [WS, path.join(WS, "sib")], not: [] },
  { name: "chained-C-folds", input: "git -C parent -C child add -A", want: [path.join(WS, "parent", "child")], not: [path.join(WS, "child")] },
  { name: "absolute-second-C-replaces", input: `git -C a -C ${fwd(ABS)} status`, want: [ABS], not: [path.join(WS, "a"), path.join(WS, "a", fwd(ABS))] },
  { name: "git-dir-segment-excluded", input: "git --git-dir=other/.git add -A", want: [WS], not: [path.join(WS, "other")] },
  { name: "empty-C-is-a-no-op", input: "git -C '' status", want: [WS], not: [] },
  { name: "non-git-command-is-cwd-only", input: "ls -la", want: [WS], not: [] },
  { name: "work-tree-resolved-from-final-dir", input: "git -C p --work-tree=wt add -A", want: [path.join(WS, "p", "wt")], not: [] },
  { name: "second-segment-counts", input: "echo hi && git -C seg2 commit -m x", want: [WS, path.join(WS, "seg2")], not: [] },
];

caseBegin("repos-of-command-table", "hooks/lib/repo-ignore/command-repos.js");
test("repos-of-command-table", () => {
  const reposOfCommand = F.need(MOD, "reposOfCommand");
  for (const { name, input, want, not } of CASES) {
    const got = reposOfCommand(input, WS);
    assert.ok(Array.isArray(got), `${name}: returns an array: ${JSON.stringify(got)}`);
    for (const w of want) assert.ok(got.some((g) => F.samePath(g, w)), `${name}: contains ${w}: ${JSON.stringify(got)}`);
    for (const x of not) assert.ok(!got.some((g) => F.samePath(g, x)), `${name}: excludes ${x}: ${JSON.stringify(got)}`);
    const keys = got.map((g) => fwd(g).toLowerCase());
    assert.equal(new Set(keys).size, keys.length, `${name}: no duplicates: ${JSON.stringify(got)}`);
  }
});
caseEnd();

caseBegin("repos-of-command-unresolvable-input-does-not-throw", "hooks/lib/repo-ignore/command-repos.js");
test("repos-of-command-unresolvable-input-does-not-throw", () => {
  const reposOfCommand = F.need(MOD, "reposOfCommand");
  for (const input of ["git -C $VAR add -A", "git -C \"$(pwd)/x\" status", "", "git -C", "'unterminated"]) {
    let got;
    assert.doesNotThrow(() => {
      got = reposOfCommand(input, WS);
    }, `input ${JSON.stringify(input)}`);
    assert.ok(got.some((g) => F.samePath(g, WS)), `${JSON.stringify(input)}: cwd always included`);
  }
});
caseEnd();

// hook(cwd, payload) — one PreToolUse run; payload a string is sent raw.
function hook(cwd, payload) {
  if (!fs.existsSync(HOOK)) throw new Error("NOT YET IMPLEMENTED: hooks/pre-bash-repo-ignore.js does not exist");
  const env = Object.assign({}, process.env, { HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: CONF });
  delete env.WORKTREE_BASE_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  const input = typeof payload === "string" ? payload
    : JSON.stringify({ session_id: "test-3166-pb", hook_event_name: "PreToolUse", tool_name: "Bash", cwd, tool_input: payload });
  return F.runNode([HOOK], { cwd, env, input });
}

function assertAllowed(r, label) {
  assert.equal(r.rc, 0, `${label}: rc=${r.rc} err=${r.err}`);
  assert.ok(!/"(deny|block|ask)"/.test(r.out), `${label}: never blocks: ${r.out}`);
}

let n = 0;
const repoAt = (dir) => F.makeRepo(dir);

caseBegin("sibling-repo-of-git-C-is-registered", "hooks/pre-bash-repo-ignore.js");
test("sibling-repo-of-git-C-is-registered", () => {
  const ws = path.join(SB, `sib-${++n}`);
  const here = repoAt(path.join(ws, "here"));
  const sib = repoAt(path.join(ws, "sib"));
  const r = hook(here, { command: "git -C ../sib add -A" });
  assertAllowed(r, "sibling");
  assert.ok(registered(sib), "sibling registered");
  assert.ok(registered(here), "cwd repo registered");
});
caseEnd();

caseBegin("chained-C-registers-the-folded-repo-only", "hooks/pre-bash-repo-ignore.js");
test("chained-C-registers-the-folded-repo-only", () => {
  const ws = path.join(SB, `chain-${++n}`);
  fs.mkdirSync(ws, { recursive: true });
  const folded = repoAt(path.join(ws, "parent", "child"));
  const wrong = repoAt(path.join(ws, "child"));
  assertAllowed(hook(ws, { command: "git -C parent -C child add -A" }), "chained");
  assert.ok(registered(folded), "parent/child registered");
  assert.ok(!registered(wrong), "<cwd>/child not registered");
});
caseEnd();

caseBegin("git-dir-segment-is-not-registered", "hooks/pre-bash-repo-ignore.js");
test("git-dir-segment-is-not-registered", () => {
  const ws = path.join(SB, `gd-${++n}`);
  fs.mkdirSync(ws, { recursive: true });
  const other = repoAt(path.join(ws, "other"));
  assertAllowed(hook(ws, { command: "git -C other --git-dir=.git add -A" }), "git-dir");
  assert.ok(!registered(other), "a --git-dir segment is skipped (fail-closed)");
});
caseEnd();

caseBegin("registered-repo-gets-no-write", "hooks/pre-bash-repo-ignore.js");
test("registered-repo-gets-no-write", () => {
  const main = repoAt(path.join(SB, `reg-${++n}`, "main"));
  fs.appendFileSync(excludeFile(main), ".claude/worktrees/\n");
  const past = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(excludeFile(main), past, past);
  const before = fs.statSync(excludeFile(main));
  const body = fs.readFileSync(excludeFile(main), "utf8");
  assertAllowed(hook(main, { command: "git status" }), "registered");
  assert.equal(fs.readFileSync(excludeFile(main), "utf8"), body);
  assert.equal(fs.statSync(excludeFile(main)).mtimeMs, before.mtimeMs, "no rewrite");
});
caseEnd();

caseBegin("odd-inputs-are-allowed-without-crash", "hooks/pre-bash-repo-ignore.js");
test("odd-inputs-are-allowed-without-crash", () => {
  const ws = path.join(SB, `odd-${++n}`);
  fs.mkdirSync(ws, { recursive: true });
  assertAllowed(hook(ws, "{not json"), "broken stdin JSON");
  assertAllowed(hook(ws, ""), "empty stdin");
  assertAllowed(hook(ws, { command: "ls -la" }), "non-git command");
  assertAllowed(hook(ws, { command: "git -C no-such-dir add -A" }), "nonexistent -C");
  assertAllowed(hook(ws, { command: "git -C $VAR add -A" }), "$VAR -C");
  assertAllowed(hook(ws, {}), "no command field");
  assert.deepEqual(fs.readdirSync(ws), [], "nothing created in a non-repo cwd");
});
caseEnd();

caseBegin("work-tree-target-is-registered", "hooks/pre-bash-repo-ignore.js");
test("work-tree-target-is-registered", () => {
  const ws = path.join(SB, `wt-${++n}`);
  fs.mkdirSync(ws, { recursive: true });
  const target = repoAt(path.join(ws, "tree"));
  assertAllowed(hook(ws, { command: "git --work-tree=tree status" }), "work-tree");
  assert.ok(registered(target), "--work-tree target registered");
});
caseEnd();

// S7: the backstop is file work only (ensureRepo with allowGit:false). A preload logs every git
// spawn of the hook process; the targets include ones the file path cannot resolve, where a git
// fallback would show up (a non-repo cwd and a --separate-git-dir repo).
caseBegin("backstop-never-spawns-git", "hooks/pre-bash-repo-ignore.js");
test("backstop-never-spawns-git", () => {
  const ws = path.join(SB, `nogit-${++n}`);
  fs.mkdirSync(ws, { recursive: true });
  const plain = repoAt(path.join(ws, "plain"));
  const sep = path.join(ws, "sep");
  F.git(["init", "-q", "--separate-git-dir", path.join(SB, `sep-gd-${n}`), sep]);
  F.git(["-C", sep, "config", "core.hooksPath", "/dev/null"]);
  const log = path.join(SB, `git-spawns-${n}.log`);
  const preload = path.join(SB, `log-git-${n}.js`);
  fs.writeFileSync(preload, [
    "const fs = require('fs');",
    "const cp = require('child_process');",
    `const log = ${JSON.stringify(log)};`,
    "const isGit = (f) => /(^|[\\\\/\\s])git(\\.exe)?(\\s|$)/.test(String(f));",
    "for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {",
    "  const orig = cp[k];",
    "  cp[k] = function (file, ...rest) {",
    "    if (isGit(file)) fs.appendFileSync(log, `${k} ${file} ${JSON.stringify(rest[0])}\\n`);",
    "    return orig.call(this, file, ...rest);",
    "  };",
    "}",
    "",
  ].join("\n"));
  if (!fs.existsSync(HOOK)) throw new Error("NOT YET IMPLEMENTED: hooks/pre-bash-repo-ignore.js does not exist");
  const env = Object.assign({}, process.env, { HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: CONF });
  delete env.WORKTREE_BASE_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  const input = JSON.stringify({ session_id: "test-3166-pb", hook_event_name: "PreToolUse", tool_name: "Bash", cwd: ws,
    tool_input: { command: "git -C plain status && git -C sep status && git -C none status" } });
  const r = F.runNode(["-r", preload, HOOK], { cwd: ws, env, input });
  assertAllowed(r, "no-git");
  assert.ok(registered(plain), "fixture: the preload did not stop the hook (plain repo registered)");
  assert.ok(!fs.existsSync(log), `the backstop spawned git: ${fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""}`);
});
caseEnd();

caseBegin("settings-wires-the-backstop-on-bash", "settings.json");
test("settings-wires-the-backstop-on-bash", () => {
  const settings = JSON.parse(fs.readFileSync(F.rel("settings.json"), "utf8"));
  const entries = ((settings.hooks || {}).PreToolUse || []).filter((e) => {
    try {
      return new RegExp(`^(?:${e.matcher})$`).test("Bash");
    } catch (_e) {
      return false;
    }
  });
  const hooks = entries.flatMap((e) => e.hooks || []);
  const wired = hooks.filter((h) => /hooks\/pre-bash-repo-ignore\.js/.test(String(h.command || "")));
  assert.equal(wired.length, 1, `one Bash PreToolUse hook runs pre-bash-repo-ignore.js: ${JSON.stringify(hooks)}`);
  assert.equal(wired[0].timeout, 15);
  assert.match(wired[0].command, /^node "\$AGENTS_MAIN_ROOT\/hooks\/pre-bash-repo-ignore\.js"$/);
});
caseEnd();

// TL3: one real `claude -p` run whose project settings hold only the real Bash PreToolUse entry for
// this hook (copied from settings.json, path made absolute); --setting-sources project keeps the
// user's own settings and hooks out. Gated on RUN_TL3 and a claude on PATH (rules/test/claude-e2e.md).
const hasClaude = () => {
  const p = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 30000 });
  return !p.error && p.status === 0;
};
const TL3_SKIP = !tl3Enabled() || !hasClaude();

caseBegin("tl3-real-host-runs-the-backstop-before-bash", "settings.json");
test("tl3-real-host-runs-the-backstop-before-bash", { skip: TL3_SKIP, timeout: 200000 }, () => {
  const real = JSON.parse(fs.readFileSync(F.rel("settings.json"), "utf8"));
  const entry = ((real.hooks || {}).PreToolUse || []).map((e) => ({ matcher: e.matcher,
    hook: (e.hooks || []).find((h) => /hooks\/pre-bash-repo-ignore\.js"/.test(String(h.command || ""))) })).find((e) => e.hook);
  assert.ok(entry, "NOT YET IMPLEMENTED: settings.json has no PreToolUse entry for hooks/pre-bash-repo-ignore.js");
  const main = repoAt(path.join(SB, `tl3-${++n}`, "main"));
  assert.ok(!registered(main), "fixture: the repo starts unregistered");
  const hookDef = Object.assign({}, entry.hook, { command: entry.hook.command.replace("$AGENTS_MAIN_ROOT", fwd(F.rel(""))) });
  fs.mkdirSync(path.join(main, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(main, ".claude", "settings.json"), JSON.stringify({
    permissions: { allow: ["Bash(git status)"] },
    hooks: { PreToolUse: [{ matcher: entry.matcher, hooks: [hookDef] }] },
  }, null, 2));
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: CONF });
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "NODE_OPTIONS", "WORKTREE_BASE_DIR"]) delete env[k];
  const r = spawnSync("claude", ["-p", "Run exactly this Bash command and nothing else, then stop: git status",
    "--session-id", randomUUID(), "--setting-sources", "project", "--output-format", "json", "--max-turns", "3"],
  { cwd: main, env, encoding: "utf8", timeout: 180000 });
  const show = `rc=${r.status} error=${r.error && r.error.code} out=${String(r.stdout).slice(0, 1200)} err=${String(r.stderr).slice(0, 600)}`;
  assert.ok(/^\s*\{/.test(String(r.stdout || "")), `claude -p gave a JSON result: ${show}`);
  assert.ok(registered(main), `the real host ran the backstop and registered the repo: ${show}`);
});
caseEnd();

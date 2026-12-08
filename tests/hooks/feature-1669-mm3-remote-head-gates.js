#!/usr/bin/env node
// feature-1669-mm3-remote-head-gates.js — #1669 MM-3c: the remote-head delete CLI call passes every PreToolUse gate.
// Tests: hooks/workflow-gate.js, hooks/bash-guard.js, hooks/confirm-forge-target-ownership.js
// Tags: scope:issue-specific, merge-to-main, remote-head, merge-gate, forge-ownership, TL2
// TL2: each hook spawned with a Bash payload over a v5 fixture state (user_verification complete,
// merge_to_main pending) in a linked worktree of a github-origin fixture repo, a fake gh first on PATH.
"use strict";

// TL3 gap (not caught here): Claude Code really routing the MM-3c Bash call through the registered
// PreToolUse hooks in settings.json order, and the real gh token answering the ownership probes.
// Closest-to-action mitigation: the merged-allow-deny registration test. category: hook-registration.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
const CHECKOUT = path.resolve(__dirname, "..", "..");
const fwd = (p) => p.replace(/\\/g, "/");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f1669-gates-"));
process.on("exit", () => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const CFG = path.join(TMP, "cfg");
const BIN = path.join(TMP, "bin");
const REPO = path.join(TMP, "repo");
const WT = path.join(TMP, "wt");
const TRANSCRIPTS = path.join(TMP, "transcripts");
for (const d of [CFG, BIN, TRANSCRIPTS]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(CFG, ".env"), "CONFIRM_DETAIL=off\n");

// A gh stub that answers nothing: every probe fails, every argv is logged; gh.cmd covers cmd.exe callers.
const GH_LOG = path.join(TMP, "gh-args.log");
fs.writeFileSync(GH_LOG, "");
fs.writeFileSync(path.join(BIN, "gh"), "#!/usr/bin/env bash\nprintf '%s\\n' \"$*\" >> \"${F1669_GH_LOG:-/dev/null}\"\necho 'fake gh: unsupported' >&2\nexit 2\n", { mode: 0o755 });
fs.writeFileSync(path.join(BIN, "gh.cmd"), "@bash \"%~dp0gh\" %*\r\n");

// PATH minus every dir holding a real gh/glab, so a missed stub never reaches the live forge.
const pathWithout = (names) => String(process.env.PATH || "").split(path.delimiter).filter((d) =>
  !names.some((n) => ["", ".exe", ".cmd"].some((ext) => fs.existsSync(path.join(d, n + ext))))).join(path.delimiter);

function git(args, cwd) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr || r.error}`);
  return r.stdout;
}
gitInit(REPO);
git(["config", "user.email", "t@example.com"], REPO);
git(["config", "user.name", "t"], REPO);
git(["config", "core.autocrlf", "false"], REPO);
fs.writeFileSync(path.join(REPO, "README.md"), "base\n");
git(["add", "README.md"], REPO);
git(["commit", "-q", "-m", "base"], REPO);
git(["branch", "-M", "main"], REPO);
git(["remote", "add", "origin", "https://github.com/example/repo.git"], REPO);
git(["update-ref", "refs/remotes/origin/main", "HEAD"], REPO);
git(["worktree", "add", "-q", "-b", "feature/1669-mm3", fwd(WT), "main"], REPO);

const ENV = Object.assign({}, process.env, {
  AGENTS_MAIN_ROOT: fwd(CFG),
  CLAUDE_PROJECT_DIR: fwd(REPO),
  CLAUDE_TRANSCRIPT_BASE_DIR: fwd(TRANSCRIPTS),
  ENFORCE_WORKTREE: "on",
  ENFORCE_WORKTREE_EXCLUDE: "",
  F1669_GH_LOG: fwd(GH_LOG),
  PATH: BIN + path.delimiter + pathWithout(["gh", "glab"]),
});
for (const k of ["CONFIRM_DETAIL", "AUTO_MERGE_PR", "DEFAULT_BRANCHES", "NODE_OPTIONS", "GITLAB_HOSTNAME",
  "GITLAB_SSH_HOSTNAME", "WORKFLOW_SESSION_ID", "GH_REPO", "GH_HOST", "GH_TOKEN", "GITHUB_TOKEN"]) delete ENV[k];

// state(sid, steps) — a fixture.js v5 state up to user_verification plus the given step statuses.
function state(sid, steps) {
  const spec = JSON.stringify({ sid, upto: "user_verification", steps, cwd: fwd(WT) });
  const r = spawnSync(process.execPath, [path.join(__dirname, "feature-2527-auto-merge-pr-fix", "fixture.js"), spec],
    { env: ENV, encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) throw new Error(`fixture.js rejected ${spec}: ${r.stderr}`);
}

// verdict(hook, sid, command) — the hook's last decision on a Bash payload whose cwd is the worktree:
// a permissionDecision (deny|ask|allow) wins over the legacy decision (block|approve); none when silent.
function verdict(hook, sid, command) {
  const input = JSON.stringify({ tool_name: "Bash", session_id: sid,
    tool_input: { command, cwd: fwd(WT), description: "test" } });
  const r = spawnSync(process.execPath, [path.join(CHECKOUT, "hooks", hook)],
    { input, env: ENV, cwd: TMP, encoding: "utf8", timeout: 60000 });
  let v = "none";
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    let j = null;
    try { j = JSON.parse(line); } catch (_e) { continue; }
    if (!j || typeof j !== "object") continue;
    const hso = j.hookSpecificOutput;
    if (hso && typeof hso.permissionDecision === "string") v = hso.permissionDecision;
    else if (typeof j.decision === "string") v = j.decision;
  }
  return { v, status: r.status, raw: `rc=${r.status} stdout=${String(r.stdout).slice(0, 400)} stderr=${String(r.stderr).slice(0, 400)}` };
}

// passed(r) — the hook ran to a decision (exit 0) and that decision neither stops nor asks;
// a crashing hook prints nothing, so a bare "no stop" verdict alone would pass vacuously.
function passed(r) {
  assert.equal(r.status, 0, `hook exit status: ${r.raw}`);
  assert.ok(!STOPS.includes(r.v), `verdict ${r.v}: ${r.raw}`);
}

const STOPS = ["block", "deny", "ask"];
const MM3_STEPS = "user_verification=complete;merge_to_main=pending";
const DELETE_CLI = `bash "${fwd(CFG)}/skills/merge-to-main/scripts/delete-remote-head.sh" "${fwd(WT)}" 42`;
state("f1669-mm3", MM3_STEPS);
state("f1669-uvp", "user_verification=pending");

caseBegin("workflow-gate lets the MM-3c delete CLI through at merge_to_main", "hooks/workflow-gate.js");
test("workflow-gate: the delete-remote-head.sh call is neither blocked nor asked", () => {
  passed(verdict("workflow-gate.js", "f1669-mm3", DELETE_CLI));
});
caseEnd();

caseBegin("bash-guard lets the MM-3c delete CLI through", "hooks/bash-guard.js");
test("bash-guard: the one-command bash <script> <args> form is not denied", () => {
  passed(verdict("bash-guard.js", "f1669-mm3", DELETE_CLI));
  passed(verdict("bash-guard.js", "f1669-no-state", DELETE_CLI));
});
caseEnd();

// Controls: the same harness observes a bash-guard deny, so the pass above is a real decision.
// While the early write gate is active (judge.js judgeUnderInterlock) literal denies go quiet, so the
// chained form is judged in a session with no state; a git-deviant form denies even under the interlock.
caseBegin("bash-guard denies the MM-3c delete CLI chained with &&", "hooks/bash-guard.js");
test("bash-guard: the CLI call chained with && is denied outside the write-gate interlock", () => {
  const r = verdict("bash-guard.js", "f1669-no-state", `${DELETE_CLI} && true`);
  assert.equal(r.status, 0, `hook exit status: ${r.raw}`);
  assert.equal(r.v, "deny", r.raw);
});
caseEnd();

caseBegin("bash-guard still judges at merge_to_main: a git-deviant push is denied", "hooks/bash-guard.js");
test("bash-guard: git push origin +main is denied in the merge_to_main state", () => {
  const r = verdict("bash-guard.js", "f1669-mm3", "git push origin +main");
  assert.equal(r.status, 0, `hook exit status: ${r.raw}`);
  assert.equal(r.v, "deny", r.raw);
});
caseEnd();

caseBegin("ownership guard stays silent on the MM-3c delete CLI", "hooks/confirm-forge-target-ownership.js");
test("ownership guard: the CLI call carries no gh write on its command line, so no ask", () => {
  passed(verdict("confirm-forge-target-ownership.js", "f1669-mm3", DELETE_CLI));
});
caseEnd();

// Control: the guard's scope is issue CREATION (detect.js classifyEndpoint), so a repos/<o>/<r>/git/refs
// DELETE is out of scope and answered with a silent {} even on its own command line — the CLI's silence
// above is therefore not owed to the script wrapper hiding the gh call.
caseBegin("ownership guard is silent on a bare gh api ref DELETE", "hooks/confirm-forge-target-ownership.js");
test("ownership guard: a bare gh api -X DELETE of a ref is out of scope and passes silently", () => {
  const r = verdict("confirm-forge-target-ownership.js", "f1669-mm3", "gh api -X DELETE repos/o/r/git/refs/heads/x");
  assert.equal(r.status, 0, `hook exit status: ${r.raw}`);
  assert.equal(r.v, "none", r.raw);
});
caseEnd();

caseBegin("workflow-gate blocks the squash merge while user_verification is pending", "hooks/workflow-gate.js");
test("workflow-gate: gh pr merge 42 --squash is blocked before user verification", () => {
  const r = verdict("workflow-gate.js", "f1669-uvp", "gh pr merge 42 --squash");
  assert.equal(r.v, "block", r.raw);
});
caseEnd();

"use strict";
// Golden cases for #3275 (tests/bin/feature-3275-directive-golden.js and capture.js). Not a test on
// its own. collect(ctx) runs every case against the dirs the caller pinned (harness isolate()) and
// returns { "<group>/<name>": "<stdout>" }; golden.json holds what the pre-#3275 code printed.
//
// Groups:
//   emit/*      — next-step's emit() called directly: each ACTION x hint empty / non-empty, plus the
//                 optional SKIP_HINT, WAIT, gate and note lines.
//   nextstep/*  — real bin/workflow/next-step runs on seeded states (one per verdict path).
//   init/*      — workflow-init's directive.js emitDone / emitAskUser / emitBlocked.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const EMIT_JS = path.join(ROOT, "bin", "workflow", "lib", "next-step", "emit.js");
const DIRECTIVE_JS = path.join(ROOT, "bin", "workflow", "lib", "workflow-init", "directive.js");
const NEXT_STEP = path.join(ROOT, "bin", "workflow", "next-step");

const EMIT_CASES = [
  ["invoke-hint", ["invoke", "write-code", "Run /write-code via the Skill tool.", "write_code"]],
  ["invoke-empty-hint", ["invoke", "write-code", "", "write_code"]],
  ["done-hint", ["done", "", "Session handed to downstream-x.", "workflow-aborted"]],
  ["done-empty-hint", ["done", "", "", "workflow-complete"]],
  ["blocked-hint", ["blocked", "", "Resolve the conflict, then re-run next-step.", "merge-conflict"]],
  ["blocked-empty-hint", ["blocked", "", "", "session-id-unresolved"]],
  ["abort-hint", ["abort", "", "State file is unreadable; recover it.", "corrupt-state"]],
  ["abort-empty-hint", ["abort", "", "", "corrupt-state: unreadable or non-object JSON"]],
  ["paused-hint", ["paused", "", "next-step is quiet. Take no workflow action.", "next-step-paused"]],
  ["paused-empty-hint", ["paused", "", "", "next-step-paused"]],
  ["invoke-skip-hint", ["invoke", "review-tests", "Run /review-tests via the Skill tool.", "review_tests", "SKIP_CANDIDATE"]],
  ["invoke-wait", ["invoke", "get-release-approval", "Run /get-release-approval via the Skill tool.", "release_approval", "", "", "human-approval"]],
  ["invoke-gate-line", ["invoke", "make-detail-plan", "Run /make-detail-plan via the Skill tool.", "detail", "", "GATE=CONFIRM_DETAIL"]],
  ["blocked-all-optional", ["blocked", "", "Wait for the reviewer.", "pr-review", "SKIP_X", "GATE=G", "pr-merge"]],
].map(([name, args]) => ({ name, args }));
EMIT_CASES.push({ name: "invoke-note-line", args: ["invoke", "run-tests", "Run /run-tests via the Skill tool.", "run_tests"], note: "DELIVERY_PATH_MISMATCH=pull_request" });

const INIT_CASES = [
  ["done", "emitDone", ["/ckpt/a.json", "worktree"]],
  ["ask-user", "emitAskUser", ["/ckpt/b.json", "pick-issue", "Which issue? #12 | \"quoted\" & more\nnext line", "1: #12 fix|2: #13 doc's"]],
  ["blocked-hint", "emitBlocked", ["/ckpt/c.json", "dirty tree", "Commit or stash first."]],
  ["blocked-no-hint", "emitBlocked", ["/ckpt/d.json", "no-repo", ""]],
].map(([name, fn, args]) => ({ name, fn, args }));

function run(args, cwd, env) {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8", timeout: 60000 });
  if (r.error) throw new Error(`${args[0]} did not run: ${r.error.message}`);
  return String(r.stdout);
}

function childEnv(neutral) {
  const env = Object.assign({}, process.env, { CLAUDE_TRANSCRIPT_BASE_DIR: path.join(neutral, "transcripts-empty") });
  delete env.CLAUDE_CODE_SESSION_ID;
  return env;
}

// Seeded next-step scenarios: [name, seed(sid, h) | null, sid | null (null = no --session)].
function nextStepScenarios(h) {
  const live = (sid) => {
    h.X.seedPlain(sid, h.ctx);
    fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), "# Intent\n\n## Issues\n\n- #3275\n");
  };
  return [
    ["no-session-blocked", null, null],
    ["no-state-invoke", null, "g3275-nostate"],
    ["corrupt-abort", (sid) => fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), "{not json"), "g3275-corrupt"],
    ["live-invoke", live, "g3275-live"],
    ["paused-marker", (sid) => { live(sid); h.X.mod("hooks/lib/next-step-pause-marker").writePauseMarker(sid, { reason: "golden" }); }, "g3275-pause"],
    ["paused-workflow-off", (sid) => { live(sid); fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.workflow-off`), "off"); }, "g3275-off"],
    ["aborted-cleanup-invoke", (sid) => { live(sid); h.X.rawAbort(sid, "abort-sentinel"); }, "g3275-abort-a"],
    ["aborted-downstream-done", (sid) => { live(sid); h.X.rawAbort(sid, "adopt-auto", { downstream_session_id: "g3275-down" }); }, "g3275-abort-b"],
    ["pm-session-paused", (sid) => {
      live(sid);
      const st = h.P.raw(sid);
      st.pm = h.P.pm({ tag: "PM-g3275", issues: [3275], archived_at: null });
      h.P.writeRaw(sid, st);
    }, "g3275-pm"],
  ];
}

// collect({ neutral, repo }) -> { key: stdout } for every case. The caller has pinned the state and
// plans dirs and created <neutral>/transcripts-empty and the git repo <repo>.
function collect(ctx) {
  const env = childEnv(ctx.neutral);
  const out = {};
  for (const c of EMIT_CASES) {
    out[`emit/${c.name}`] = run([path.join(__dirname, "emit-driver.js"), EMIT_JS, JSON.stringify(c)], ctx.neutral, env);
  }
  const h = {
    X: require("../../hooks/feature-2920-workflow-abort/fixture"),
    P: require("../../lib/pm-state-fixture"),
    ctx: { cwd: String(ctx.repo).replace(/\\/g, "/"), git_branch: "master", transcript_path: "/fixture/t/g3275.jsonl" },
  };
  for (const [name, seed, sid] of nextStepScenarios(h)) {
    if (seed) seed(sid);
    out[`nextstep/${name}`] = run(sid ? [NEXT_STEP, "--session", sid] : [NEXT_STEP], ctx.repo, env);
  }
  for (const c of INIT_CASES) {
    out[`init/${c.name}`] = run([path.join(__dirname, "init-driver.js"), DIRECTIVE_JS, JSON.stringify(c)], ctx.neutral, env);
  }
  return out;
}

module.exports = { ROOT, EMIT_CASES, INIT_CASES, collect };

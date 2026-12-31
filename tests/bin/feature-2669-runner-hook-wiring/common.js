"use strict";
// Tests: hooks/workflow-run-tests.js
// Tags: TL2, hooks, run-tests, hit-attribution, scope:issue-specific
// Shared by every part of tests/bin/feature-2669-runner-hook-wiring.js. Loading it isolates the
// workflow dirs into one temp root (removed at exit) and drops the inherited session id.

const { isolate } = require("../../lib/harness");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2669-wiring-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
delete process.env.CLAUDE_CODE_SESSION_ID;
process.on("exit", () => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const ROOT = path.join(__dirname, "..", "..", "..");
const fwd = (p) => p.replace(/\\/g, "/");
const ROOT_FWD = fwd(ROOT);
const HOOK = path.join(ROOT, "hooks", "workflow-run-tests.js");
const mod = (rel) => require(path.join(ROOT, rel));

const totals = { passed: 0, failed: 0 };
function check(name, fn) {
  let why = null;
  try {
    const r = fn();
    if (typeof r === "string") why = r;
  } catch (e) {
    why = e && e.message ? e.message : String(e);
  }
  if (why === null) {
    totals.passed += 1;
    process.stdout.write(`PASS: ${name}\n`);
  } else {
    totals.failed += 1;
    process.stdout.write(`FAIL: ${name} — ${why}\n`);
  }
}
const show = (v) => (v === undefined ? "undefined" : JSON.stringify(v));
function eq(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what || "value"}: want=${show(want)} got=${show(got)}`);
}

// seedPrefix(sid) — every step before run_tests complete, as a real session reaches run_tests.
let glossaryRepo = null;
// completeSeedStep(sid, step) — a glossary step records its glossary_check from one throwaway repo first.
function completeSeedStep(sid, step) {
  const wf = mod("hooks/workflow-state");
  const { GLOSSARY_STEPS, completeWithRecord } = require("../../lib/glossary-check-record");
  if (!GLOSSARY_STEPS.includes(step)) return wf.markStep(sid, step, "complete");
  if (!glossaryRepo) {
    glossaryRepo = path.join(TMP, "glossary-repo");
    fs.mkdirSync(glossaryRepo, { recursive: true });
    require("../../lib/harness").gitInit(glossaryRepo);
  }
  completeWithRecord(sid, step, glossaryRepo, wf.markStep);
}

const SEED_SID = "s-2669-seed";
function completePrefix(sid) {
  const approval = mod("hooks/workflow-state/completion-approval.js");
  for (const s of ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests", "review_tests", "write_code"]) {
    if (approval.isApprovalGatedStep(s)) mod("tests/lib/plan-approval-fixture.js").approveLive(sid, s);
    completeSeedStep(sid, s);
  }
}

// The prefix starts a CLI per glossary step (seconds), so it runs once, for SEED_SID; every session gets a
// copy under its own id. A plan artifact's text stays as it was: the approval records its hash.
// A directory (`<sid>.control`) is copied as it is: its snapshot file names carry the content hash.
let seeded = false;
function seedPrefix(sid) {
  if (!seeded) {
    // branching_complete records the cwd's worktree, whose staged files review_tests then judges.
    const prev = process.cwd();
    process.chdir(TMP);
    try { completePrefix(SEED_SID); } finally { process.chdir(prev); }
  }
  seeded = true;
  const { WORKFLOW_STATE_DIR: state, WORKFLOW_PLANS_DIR: plans } = process.env;
  for (const dir of [state, plans]) {
    for (const name of fs.readdirSync(dir).filter((n) => n.startsWith(SEED_SID))) {
      const from = path.join(dir, name);
      const to = path.join(dir, name.replace(SEED_SID, sid));
      if (fs.statSync(from).isDirectory()) {
        fs.cpSync(from, to, { recursive: true });
        continue;
      }
      const text = fs.readFileSync(from, "utf8");
      fs.writeFileSync(to, dir === state ? text.replaceAll(SEED_SID, sid) : text);
    }
  }
}

// hook(sid, command, exitCode, stdout) — one PostToolUse call of the real hook, in a child;
// -> the hook's own stdout (its systemMessage carries the demotion reason).
function hook(sid, command, exitCode, stdout) {
  const input = { tool_name: "Bash", session_id: sid, tool_input: { command, cwd: ROOT_FWD }, tool_response: { exit_code: exitCode, stdout } };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8", timeout: 30000, env: process.env, cwd: TMP });
  if (r.error) throw new Error(`hook did not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`hook exit ${r.status}: ${r.stderr}`);
  return r.stdout || "";
}

function runTests(sid) {
  const s = mod("hooks/workflow-state").readState(sid);
  return (s && s.steps && s.steps.run_tests) || {};
}

const errText = (e) => (e && e.message ? e.message : String(e));

// baselineCli(sid, worktree) — one run of the real bin/run-tests-baseline over sid's recorded state.
function baselineCli(sid, worktree) {
  const cache = path.join(TMP, `rtb-cache-${sid}`);
  fs.mkdirSync(cache, { recursive: true });
  const r = spawnSync("bash", [fwd(path.join(ROOT, "bin", "run-tests-baseline")), "--session", sid, "--worktree", worktree, "--per-test-timeout", "10"], {
    encoding: "utf8", timeout: 120000, env: Object.assign({}, process.env, { RUN_ALL_CACHE_DIR: fwd(cache) }), cwd: TMP,
  });
  return { status: r.status, stdout: (r.stdout || "").replace(/\r/g, ""), stderr: r.stderr || "", error: r.error ? r.error.message : null };
}

module.exports = { TMP, ROOT, ROOT_FWD, fwd, mod, totals, check, show, eq, seedPrefix, hook, runTests, errText, baselineCli };

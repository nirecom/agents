"use strict";
// tests/lib/review-tests-recovery-fixture.js
// Shared WARNINGS_ACCEPTED recovery fixture of tests/hooks/feature-2664-review-tests-recovery.js and
// tests/hooks/feature-2478-review-tests-unreviewed-recovery.js (and feature-2929-unreviewed-over-limit.js). make() runs after harness isolate(): it builds
// the temp tree, points AGENTS_MAIN_ROOT and the transcript dir at it, and returns the helpers.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("./harness");

const ROOT = path.resolve(__dirname, "..", "..");

function make() {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2664rt-"));
  const CFG = path.join(TMP, "cfg");
  fs.mkdirSync(CFG);
  fs.writeFileSync(path.join(CFG, ".env"), "");
  fs.mkdirSync(path.join(TMP, "transcripts"));
  fs.mkdirSync(path.join(TMP, "nogit"));
  process.env.AGENTS_MAIN_ROOT = CFG;
  process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
  delete process.env.CLAUDE_PROJECT_DIR;
  delete process.env.WORKFLOW_SESSION_ID;
  const cleanup = () => fs.rmSync(TMP, { recursive: true, force: true });

  const STATE = process.env.WORKFLOW_STATE_DIR;
  const PLANS = process.env.WORKFLOW_PLANS_DIR;
  const A = require("./accept-sentinel-fixture");
  // accept(_sid) -> the ACCEPTED sentinel with its accept reason (#3262: the user approves it in the ask prompt).
  const accept = (_sid) => A.sentinelLine("WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED", "review_tests", "review-tests-warnings");
  const NOTHING = "nothing to accept";
  const UNREVIEWED = "test-review-unreviewed.txt";
  const ev = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
  const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));

  const git = (dir, ...a) => {
    const r = spawnSync("git", ["-C", dir, ...a], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  };
  const stage = (repo, rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), `${body}\n`);
    git(repo, "add", "--", rel);
  };
  let seq = 0;
  // repo(wsid) -> a repo with tests/x.sh (Tests: hooks/impl.js) and hooks/impl.js staged; wsid names a WORKTREE_NOTES.md
  // Session-ID (left unstaged) that makes the workflow session id differ from the CC session id.
  function repo(wsid) {
    const d = path.join(TMP, `repo-${++seq}`).replace(/\\/g, "/");
    gitInit(d);
    git(d, "config", "user.email", "t@example.invalid");
    git(d, "config", "user.name", "T");
    fs.writeFileSync(path.join(d, "README.md"), "seed\n");
    git(d, "add", "README.md");
    git(d, "commit", "-qm", "init");
    stage(d, "tests/x.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js");
    stage(d, "hooks/impl.js", "impl");
    if (wsid) fs.writeFileSync(path.join(d, "WORKTREE_NOTES.md"), `# notes\n\nSession-ID: ${wsid}\n`);
    return d;
  }
  const fp = (d, sid) => ev.computeReviewScopeFingerprint(d, { sessionId: sid }).fingerprint;
  // seed(sid) — every step before review_tests complete (detail with its plan, #3143 S6), review_tests in_progress.
  function seed(sid) {
    const steps = {};
    for (const s of ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests"]) steps[s] = { status: "complete" };
    steps.review_tests = { status: "in_progress" };
    steps.write_code = { status: "complete" };
    for (const s of ["run_tests", "review_security", "docs", "review_docs", "user_verification", "cleanup", "pre_final_report_gate", "final_report"]) steps[s] = { status: "pending" };
    fs.writeFileSync(path.join(STATE, `${sid}.json`), JSON.stringify({ version: 1, session_id: sid, steps, closes_issues: [2664] }));
    fs.writeFileSync(path.join(PLANS, `${sid}-detail.md`), "# detail\n");
  }
  const ctl = (sid, name) => path.join(STATE, `${sid}.control`, name);
  function put(sid, name, body) {
    fs.mkdirSync(path.join(STATE, `${sid}.control`), { recursive: true });
    fs.writeFileSync(ctl(sid, name), body);
    return ctl(sid, name);
  }
  // marker(sid, kind, rc, line2) -> the control marker path (kind: "terminal" | "continuing" | "unreviewed").
  const marker = (sid, kind, rc, line2) => put(sid, `test-review-${kind}.txt`, `${rc}\n${line2 == null ? "" : line2}\n`);
  // fallbackRaw(sid, firstLine, markerPath, offsetSec) — the exit-3 fallback output, its mtime set
  // offsetSec relative to the marker's; firstLine "" writes a file with no non-empty line at all.
  // #3123 D3: the raw's verdict is no longer judged — any owned raw newer than the marker is fallback-3.
  function fallbackRaw(sid, firstLine, markerPath, offsetSec = 2) {
    const p = path.join(PLANS, `${sid}-test-review-fallback-raw.md`);
    fs.writeFileSync(p, firstLine === "" ? "\n  \n" : `\n${firstLine}\n- tests/x.sh misses the error path\n`);
    const t = fs.statSync(markerPath).mtimeMs / 1000 + offsetSec;
    fs.utimesSync(p, t, t);
  }
  // ownWsid(wsid, sid) — the plan context of wsid records the CC session sid, so the resolver trusts wsid.
  function ownWsid(wsid, sid) {
    fs.writeFileSync(path.join(PLANS, `${wsid}-context.md`), `# context\nsession-id: ${sid}\n`);
  }
  // glossary(sid, d) — the glossary_check record a restore-to-complete crosses (#2529).
  function glossary(sid, d) {
    const env = Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: d });
    spawnSync(process.execPath, [path.join(ROOT, "bin", "check-glossary-drift"), "--session", sid, "--step", "review_tests", "--record"],
      { cwd: d, env, encoding: "utf8", timeout: 60000 });
  }
  // send(sid, d, wsid, opts) -> stdout+stderr of workflow-mark.js on opts.cmd (default accept(sid)); opts.ccSid exports CLAUDE_CODE_SESSION_ID.
  function send(sid, d, wsid, opts = {}) {
    glossary(sid, d);
    if (wsid) glossary(wsid, d);
    const env = Object.assign({}, process.env);
    delete env.CLAUDE_PROJECT_DIR;
    delete env.CLAUDE_CODE_SESSION_ID;
    if (opts.ccSid) env.CLAUDE_CODE_SESSION_ID = opts.ccSid;
    const input = JSON.stringify({ session_id: sid, tool_name: "Bash", tool_input: { command: opts.cmd || accept(sid) }, cwd: d });
    const r = spawnSync(process.execPath, [path.join(ROOT, "hooks", "workflow-mark.js")],
      { input, env, cwd: d, encoding: "utf8", timeout: 60000 });
    assert.ok(!r.error, `hook ran: ${r.error && r.error.message}`);
    return `${r.stdout || ""}${r.stderr || ""}`;
  }
  const rawState = (sid) => JSON.parse(fs.readFileSync(path.join(STATE, `${sid}.json`), "utf8"));
  const reviewTests = (sid) => {
    const { readState } = require(path.join(ROOT, "hooks", "workflow-state"));
    const s = readState(sid);
    return (s && s.steps && s.steps.review_tests) || {};
  };
  const status = (sid) => reviewTests(sid).status;
  // recoverySources(sid) -> every `source` value carried by the recovery batch's events.
  const recoverySources = (sid) => (rawState(sid).events || [])
    .filter((e) => e && /^accept-.*review-tests$/.test(String(e.origin || "")))
    .map((e) => JSON.stringify(e)).join("\n");
  // approvalTrace(sid) -> every recorded trace of an acceptance: the reason, the recovery source, the recovery events.
  const approvalTrace = (sid) => {
    const rt = reviewTests(sid);
    return JSON.stringify({ reason: rt.warnings_accepted_reason || null, source: rt.recovery_source || null, recovery: recoverySources(sid) });
  };
  let sidSeq = 0;
  const sidOf = (tag) => `rt${tag}${++sidSeq}sid`;
  // selectScope(sid, d, env) -> stdout of the real RT-2 CLI (it writes the unreviewed marker on a full selection).
  function selectScope(sid, d, env) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "bin", "select-review-scope.js"), "--session", sid, "--worktree", d],
      { env: Object.assign({}, process.env, env || {}), encoding: "utf8", timeout: 60000 });
    assert.strictEqual(r.status, 0, `select-review-scope: ${r.stderr}`);
    return r.stdout;
  }
  // #3143 S6 / #3193 D1: the recorded manifest is v3 (head, files, the detail-plan hash); an older record reads as no-record.
  const manifestOf = (sid, d) => ev.computeReviewScopeManifest(d, { sessionId: sid });
  const fpOf = (sid, d) => { const m = manifestOf(sid, d); return ev.fingerprintOfManifest(m.files, m.detail); };
  const recordManifest = (sid, d) => {
    const m = manifestOf(sid, d);
    stateIo.appendEvents(sid, [{
      kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
      value: require("./review-scope-fixture").manifestOf(m), provenance: "observed", origin: "review-tests-complete",
    }]);
  };
  function assertRecovered(sid, out, source, label) {
    assert.strictEqual(status(sid), "complete", `${label}: restored to complete (${out})`);
    assert.ok(recoverySources(sid).includes(source), `${label}: recovery source ${source}: ${recoverySources(sid)}`);
  }
  return { ROOT, TMP, STATE, PLANS, NOTHING, UNREVIEWED, accept, ev, stateIo, git, stage, repo, fp, seed, ctl, put, marker,
    fallbackRaw, ownWsid, glossary, send, rawState, reviewTests, status, recoverySources, approvalTrace, sidOf, selectScope,
    manifestOf, fpOf, recordManifest, assertRecovered, cleanup };
}

module.exports = { make };

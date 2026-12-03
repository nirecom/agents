"use strict";
// Tests: bin/approved-plan-paths, hooks/lib/approved-detail.js, hooks/workflow-gate/review-tests-evidence.js
// Tags: TL2, review-tests, approved-plan, detail-plan, cli, fail-closed, scope:issue-specific
// #1993 S1 — the approved-plan path resolver shared by the review-loop builder, the fallback brief
// and security-code: detail is listed only when its step is complete (unreadable -> exit 1), intent
// and outline whenever their artifact is present. detailElement keeps its fingerprint value.
// TL3 gap (what this test does NOT catch):
// - a real session-downstream generation resolving <first_session_id>-detail.md from a live state store
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "approved-plan-paths");
const LIB = path.join(ROOT, "hooks", "lib", "approved-detail.js");
const restore = isolate();
after(() => restore());

const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const ev = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));

const plan = (sid, role) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${role}.md`);
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
let seq = 0;
// session({ detailComplete, files }) -> a fresh sid with the named plan files written.
function session({ detailComplete = false, files = [] } = {}) {
  seq += 1;
  const sid = `f1993-app-${seq}`;
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  for (const role of files) fs.writeFileSync(plan(sid, role), `# ${role}\nbody ${seq}\n`);
  if (detailComplete) {
    const approval = {
      kind: "plan_approval", step: "detail", source: "session-inherit", reason: "fixture",
      artifact_sha256: null, artifact_session_id: null, artifact_hash_status: "not-applicable",
      provenance: "backfilled", origin: "session-inherit",
    };
    const done = { kind: "step_status", step: "detail", status: "complete", provenance: "backfilled", origin: "session-inherit" };
    appendEvents(sid, [approval, done], { origin: "session-inherit", provenance: "backfilled" });
    assert.strictEqual(stateIo.readState(sid).steps.detail.status, "complete", "fixture: detail step is complete");
  }
  return sid;
}
function run(args, extraEnv = {}) {
  assert.ok(fs.existsSync(CLI), `bin/approved-plan-paths is not implemented yet (${CLI})`);
  const env = { ...process.env, ...extraEnv };
  const res = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", timeout: 30000 });
  const rows = String(res.stdout || "").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t"));
  return { res, rows };
}
const roles = (out) => out.rows.map((r) => r[0]);
function approvedDetail() {
  assert.ok(fs.existsSync(LIB), `hooks/lib/approved-detail.js is not implemented yet (${LIB})`);
  return require(LIB).approvedDetailPath;
}

caseBegin("approved-detail-status", "hooks/lib/approved-detail.js");
test("approvedDetailPath: none before the detail step completes, even with a detail file", () => {
  const sid = session({ files: ["detail"] });
  assert.strictEqual(approvedDetail()(sid).status, "none");
});
test("approvedDetailPath: present with the owner path when complete and the file exists", () => {
  const sid = session({ detailComplete: true, files: ["detail"] });
  const r = approvedDetail()(sid);
  assert.strictEqual(r.status, "present");
  assert.ok(same(r.path, plan(sid, "detail")), `path ${r.path}`);
});
test("approvedDetailPath: unreadable when complete but the file is missing or a directory", () => {
  const missing = session({ detailComplete: true });
  assert.strictEqual(approvedDetail()(missing).status, "unreadable");
  const dir = session({ detailComplete: true });
  fs.mkdirSync(plan(dir, "detail"));
  assert.strictEqual(approvedDetail()(dir).status, "unreadable");
});
caseEnd();

caseBegin("detail-element-unchanged", "hooks/workflow-gate/review-tests-evidence.js");
test("manifest detail keeps its values: none / 16-hex sha256 of the file / detail-unreadable", () => {
  const repo = path.join(process.env.WORKFLOW_STATE_DIR, "..", "repo-detail");
  gitInit(repo);
  const m = (sid) => ev.computeReviewScopeManifest(repo, { sessionId: sid });
  const pending = session({ files: ["detail"] });
  const done = session({ detailComplete: true, files: ["detail"] });
  const lost = session({ detailComplete: true });
  assert.strictEqual(m(pending).detail, "none");
  const want = crypto.createHash("sha256").update(fs.readFileSync(plan(done, "detail"))).digest("hex").slice(0, 16);
  assert.deepStrictEqual([m(done).ok, m(done).detail], [true, want], "the detail hash is unchanged");
  assert.deepStrictEqual([m(lost).ok, m(lost).error], [false, "detail-unreadable"], "fail-closed on a lost detail");
  assert.deepStrictEqual([m("bad sid!").ok, m("bad sid!").error], [false, "detail-unreadable"], "invalid sid stays unreadable");
});
caseEnd();

caseBegin("cli-roles-and-exit", "bin/approved-plan-paths");
test("CLI: intent and outline when present; detail only once its step is complete", () => {
  const pending = session({ files: ["intent", "outline", "detail"] });
  const a = run(["--session", pending]);
  assert.strictEqual(a.res.status, 0, a.res.stderr);
  assert.deepStrictEqual(roles(a), ["intent", "outline"], a.res.stdout);
  assert.ok(same(a.rows[0][1], plan(pending, "intent")) && same(a.rows[1][1], plan(pending, "outline")), a.res.stdout);
  const done = session({ detailComplete: true, files: ["intent", "outline", "detail"] });
  const b = run(["--session", done]);
  assert.strictEqual(b.res.status, 0, b.res.stderr);
  assert.deepStrictEqual(roles(b), ["intent", "outline", "detail"], b.res.stdout);
  assert.ok(path.isAbsolute(b.rows[2][1]) && same(b.rows[2][1], plan(done, "detail")), b.res.stdout);
});
test("CLI: --role narrows the output; no plan at all is exit 0 with no line", () => {
  const done = session({ detailComplete: true, files: ["intent", "detail"] });
  const d = run(["--session", done, "--role", "detail"]);
  assert.strictEqual(d.res.status, 0, d.res.stderr);
  assert.deepStrictEqual(roles(d), ["detail"]);
  const o = run(["--session", done, "--role", "outline"]);
  assert.strictEqual(o.res.status, 0, o.res.stderr);
  assert.deepStrictEqual(o.rows, [], "outline absent -> no line");
  const empty = run(["--session", session()]);
  assert.strictEqual(empty.res.status, 0, empty.res.stderr);
  assert.strictEqual(empty.res.stdout, "");
});
test("CLI: a complete detail step without its file is exit 1 (fail-closed)", () => {
  const lost = session({ detailComplete: true, files: ["intent"] });
  for (const args of [["--session", lost], ["--session", lost, "--role", "detail"]]) {
    const r = run(args);
    assert.strictEqual(r.res.status, 1, `${args.join(" ")}: ${r.res.stdout}${r.res.stderr}`);
    assert.ok(!roles(r).includes("detail"), "no detail line on exit 1");
  }
});
test("CLI: usage errors are exit 2 (unknown flag, bad role, missing value)", () => {
  const sid = session();
  for (const args of [["--bogus"], ["--session", sid, "--role", "source"], ["--session"], ["--session", sid, "--role"]]) {
    const r = run(args);
    assert.strictEqual(r.res.status, 2, `${args.join(" ")}: ${r.res.stderr}`);
    assert.strictEqual(r.res.stdout, "", "usage error prints no path");
  }
});
test("CLI: --session omitted resolves CLAUDE_CODE_SESSION_ID; identical on re-run", () => {
  const done = session({ detailComplete: true, files: ["outline", "detail"] });
  const explicit = run(["--session", done]);
  const implicit = run([], { CLAUDE_CODE_SESSION_ID: done });
  assert.strictEqual(implicit.res.status, 0, implicit.res.stderr);
  assert.strictEqual(implicit.res.stdout, explicit.res.stdout);
  assert.strictEqual(run(["--session", done]).res.stdout, explicit.res.stdout, "idempotent");
});
caseEnd();

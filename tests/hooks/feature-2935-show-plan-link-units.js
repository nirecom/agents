#!/usr/bin/env node
// tests/hooks/feature-2935-show-plan-link-units.js
// Tests: hooks/show-plan-link/entry.js, hooks/show-plan-link/progress.js
// Tags: TL1, hooks, show-plan-link, plan-link, plan-gate, readiness, session-progress, plan-sync, fail-open, scope:issue-specific
// TL3 gap: the units run in-process; the gate probe, readiness and published-copy lookup are replaced
// on their cached modules and the sync / record helpers are injected. The whole hook (stdin, stdout,
// a real plan-sync remote) is covered by the show-plan-link hook suites.
// show-plan-link.js after-write: each written plan gets one row {stage, gate, readiness, url|path,
// reason}; a written session-progress.md is only recorded and synced, quietly and within a budget.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert/strict");
const { test, after: afterAll } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2935spl-"));
delete process.env.CLAUDE_CODE_SESSION_ID;
process.env.PLAN_SYNC_REMOTE_URL = "";
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const ROOT = path.resolve(__dirname, "..", "..");
const lib = (rel) => require(path.join(ROOT, rel));
const E = lib("hooks/show-plan-link/entry.js");
const P = lib("hooks/show-plan-link/progress.js");
const PL = lib("hooks/lib/plan-link.js");
const GATE = lib("hooks/lib/confirm-gate/plan-gate.js");
const READY = lib("hooks/lib/presentation-readiness.js");

const SID = "4c48f2bc-2287-4269-a9f7-d0dd2a5f9e7b";
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const URL = "https://example.invalid/plans/blob/main/x.md";

function withStubs(stubs, fn) {
  const saved = stubs.map(([m, k]) => [m, k, m[k]]);
  for (const [m, k, v] of stubs) m[k] = v;
  try { return fn(); } finally { for (const [m, k, v] of saved) m[k] = v; }
}
const planFile = (name) => {
  const p = path.join(PLANS, `${SID}-${name}`);
  fs.writeFileSync(p, `# ${name}\n`);
  return p;
};

caseBegin("plan-link-row-link", "hooks/show-plan-link/entry.js");
test("linkEntryFor: the sync URL, else the published copy, else the path with the reason", () => {
  const abs = planFile("outline.md");
  const run = (result) => ({ filePath: abs, absPath: abs, result });
  const copy = (url) => [[PL, "linkForFile", () => (url ? { url } : { reason: PL.REASONS.NOT_PUBLISHED })]];
  const cases = [
    { name: "pushed with url", result: { status: "pushed", url: URL }, copy: null, want: { stage: "outline", url: URL, path: abs } },
    { name: "pushed without url", result: { status: "pushed" }, copy: URL, want: { stage: "outline", path: abs, reason: PL.REASONS.UNKNOWN_FORGE } },
    { name: "sync off", result: { status: "off" }, copy: URL, want: { stage: "outline", path: abs, reason: PL.REASONS.PLAN_SYNC_OFF } },
    { name: "not provisioned", result: { status: "not-provisioned" }, copy: URL, want: { stage: "outline", path: abs, reason: PL.REASONS.NOT_PROVISIONED } },
    { name: "not pushed, published earlier", result: { status: "skipped", reason: "unchanged" }, copy: URL, want: { stage: "outline", url: URL, path: abs } },
    { name: "not pushed, never published", result: { status: "skipped", reason: "unchanged" }, copy: null, want: { stage: "outline", path: abs, reason: PL.REASONS.NOT_PUBLISHED } },
    { name: "no result", result: undefined, copy: null, want: { stage: "outline", path: abs, reason: PL.REASONS.NOT_PUBLISHED } },
    { name: "not a regular file", result: { status: "skipped", reason: "not-regular-file" }, copy: URL, want: { stage: "outline", reason: PL.REASONS.NOT_PUBLISHED } },
  ];
  for (const c of cases) withStubs(copy(c.copy), () => assert.deepEqual(E.linkEntryFor(run(c.result)), c.want, c.name));
  const throws = [[PL, "linkForFile", () => { throw new Error("remote unreadable"); }]];
  withStubs(throws, () => assert.deepEqual(E.linkEntryFor(run({ status: "skipped" })),
    { stage: "outline", path: abs, reason: PL.REASONS.NOT_PUBLISHED }, "a throwing lookup falls back to the path"));
});
caseEnd();

caseBegin("plan-link-row-gate-readiness", "hooks/show-plan-link/entry.js");
test("gateOf: the step's own probe within min(probe cap, budget); a throw is ERROR", () => {
  const seen = [];
  withStubs([[GATE, "planGateState", (step, o) => { seen.push([step, o.timeoutMs]); return "OFF"; }]], () => {
    assert.equal(E.gateOf("outline", 200), "OFF");
    assert.equal(E.gateOf("detail", 999999), "OFF");
  });
  assert.equal(seen[0][0], "outline");
  assert.equal(seen[0][1], 200, "the smaller remaining budget wins");
  assert.ok(seen[1][1] < 999999 && seen[1][1] > 0, `the probe cap wins: ${seen[1][1]}`);
  withStubs([[GATE, "planGateState", () => { throw new Error("probe failed"); }]], () => assert.equal(E.gateOf("outline", 200), "ERROR"));
});
test("readinessOf: stageReadiness on the probed gate; no session, no step or a throw is unknown", () => {
  const seen = [];
  withStubs([[READY, "stageReadiness", (sid, step, o) => { seen.push([sid, step, o.gate]); return { state: "ready" }; }]], () => {
    assert.equal(E.readinessOf(SID, "outline", "ON"), "ready");
    assert.equal(E.readinessOf("", "outline", "ON"), "unknown");
    assert.equal(E.readinessOf(SID, null, "ON"), "unknown");
  });
  assert.deepEqual(seen, [[SID, "outline", "ON"]], "readiness was asked without a session or a step");
  withStubs([[READY, "stageReadiness", () => { throw new Error("x"); }]], () => assert.equal(E.readinessOf(SID, "outline", "ON"), "unknown"));
});
test("entryFor: the row keyed by the artifact, the gate and readiness by its step", () => {
  const abs = planFile("detail.md");
  const steps = [];
  const stubs = [
    [GATE, "planGateState", (step) => { steps.push(step); return "ON"; }],
    [READY, "stageReadiness", (sid, step, o) => ({ state: `${step}:${o.gate}` })],
  ];
  const row = withStubs(stubs, () => E.entryFor({ filePath: abs, absPath: abs, result: { status: "pushed", url: URL } }, 500, SID));
  assert.deepEqual(row, { stage: "detail", url: URL, path: abs, gate: "ON", readiness: "detail:ON" });
  assert.deepEqual(steps, ["detail"]);
  const outside = path.join(SCRATCH, `${SID}-detail.md`);
  const off = withStubs(stubs, () => E.entryFor({ filePath: outside, absPath: outside, result: {} }, 500, SID));
  assert.equal(off.readiness, "unknown", "a file outside the plans dir has no step");
});
caseEnd();

caseBegin("progress-paths", "hooks/show-plan-link/progress.js");
test("progressPaths: only session-progress.md direct children of the plans dir, deduplicated", () => {
  const prog = path.join(PLANS, `${SID}-session-progress.md`);
  const abs = (p) => path.resolve(p);
  const cases = [
    { name: "Write of progress", input: { tool_name: "Write", tool_input: { file_path: prog } }, want: [abs(prog)] },
    { name: "Edit of progress", input: { tool_name: "Edit", tool_input: { file_path: prog } }, want: [abs(prog)] },
    { name: "a plan, not progress", input: { tool_name: "Write", tool_input: { file_path: path.join(PLANS, `${SID}-outline.md`) } }, want: [] },
    { name: "progress outside the plans dir", input: { tool_name: "Write", tool_input: { file_path: path.join(SCRATCH, `${SID}-session-progress.md`) } }, want: [] },
    { name: "progress in drafts/", input: { tool_name: "Write", tool_input: { file_path: path.join(PLANS, "drafts", `${SID}-session-progress.md`) } }, want: [] },
    { name: "a Bash call", input: { tool_name: "Bash", tool_input: { command: `echo > ${prog}` } }, want: [] },
    { name: "no tool_input", input: { tool_name: "Write" }, want: [] },
  ];
  for (const c of cases) assert.deepEqual(P.progressPaths(c.input, abs), c.want, c.name);
  const twice = P.progressPaths({ tool_name: "Write", tool_input: { file_path: prog } }, () => "same-key");
  assert.deepEqual(twice, ["same-key"]);
});
caseEnd();

caseBegin("progress-sync-quietly", "hooks/show-plan-link/progress.js");
test("syncProgressQuietly: syncs a recorded regular file with the remaining budget; failures are swallowed", () => {
  const a = planFile("session-progress.md");
  const missing = path.join(PLANS, `${SID}-gone-session-progress.md`);
  let t = 1000;
  const now = () => t;
  const synced = [];
  const results = [];
  const left = P.syncProgressQuietly([missing, a], { session_id: SID }, {
    sync: (p, o) => { synced.push([p, o.budgetMs]); t += 30; return { status: "pushed" }; },
    recordHost: () => ({ ok: true }), now, budgetMs: 100, results,
  });
  assert.deepEqual(synced, [[a, 100]], "a missing file was synced");
  assert.deepEqual(results, [{ filePath: a, absPath: a, result: { status: "pushed" } }]);
  assert.equal(left, 70);
  const quiet = (opts) => { const s = []; P.syncProgressQuietly([a], {}, Object.assign({ sync: (p) => { s.push(p); return {}; }, now, budgetMs: 100 }, opts)); return s; };
  assert.deepEqual(quiet({ recordHost: () => ({ ok: false }) }), [], "a failed record write still synced");
  assert.deepEqual(quiet({ recordHost: () => { throw new Error("x"); } }), [], "a throwing record write still synced");
  assert.deepEqual(quiet({ recordHost: () => ({ ok: true }), budgetMs: 0 }), [], "a spent budget still synced");
  const r = P.syncProgressQuietly([a, a], {}, { sync: () => { throw new Error("push failed"); }, recordHost: () => ({ ok: true }), now, budgetMs: 50 });
  assert.equal(r, 50, "a throwing sync is fail-open and spends nothing");
});
caseEnd();

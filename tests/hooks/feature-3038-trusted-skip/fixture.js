"use strict";
// Shared fixture of the #3038 tests (tests/hooks/feature-3038-*.js). Not a test on its own. The caller
// runs harness isolate() BEFORE requiring this file. States are seeded at the stream level through the
// #2852 / #3143 fixtures; the reset handler runs in-process under a chosen CONFIRM_* config, and the
// review-rounds rows are written straight into the record the store reads.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { withConfirmEnv } = require("../../lib/confirm-env-fixture");
const X = require("../feature-3143-reentry/fixture");

const { F } = X;
const E = X.env("f3038");
const CFG_ON = E.cfg({ CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on" });

// verdict(step, v) — one skip_verdict annotation as recordSkipVerdict writes it.
const verdict = (step, v) => ({
  kind: "step_annotation", step, key: "skip_verdict", value: { verdict: v, source: "fixture-3038", recorded_at: "2026-01-01T00:00:00.000Z" },
  provenance: "observed", origin: "record-skip-verdict",
});
const RECORDED = "recorded-verdict: fixture conditions met";
const DECLARED = "the user declared the stage unnecessary";

// events3027(o) — the #3027 stream (b119b840) up to cur (default review_security): outline skipped
// with a recorded-verdict reason, research skipped, detail skipped by mark-step with a confirmed
// verdict, then the later steps complete. o.verdicts replaces detail's verdict list; o.lateConfirm
// puts the confirm after branching_complete.
function events3027(o) {
  const opt = o || {};
  const cur = opt.cur || "review_security";
  const verdicts = opt.verdicts || ["pending", "confirm"];
  const ev = F.completeRange("workflow_init", "research");
  ev.push(F.st("outline", "skipped", "next-step-recorded-verdict-skip"), F.note("outline", "skip_reason", RECORDED));
  ev.push(F.st("research", "skipped", "mark-step"));
  ev.push(F.st("detail", "skipped", "mark-step"), F.note("detail", "skip_reason", "speculative skip of the detail stage"));
  if (opt.lateConfirm) {
    ev.push(verdict("detail", "pending"));
    ev.push(...F.completeRange("branching_complete", "write_tests"));
    ev.push(verdict("detail", "confirm"));
    ev.push(...F.completeRange("write_tests", cur));
  } else {
    for (const v of verdicts) ev.push(verdict("detail", v));
    ev.push(...F.completeRange("branching_complete", cur));
  }
  return ev;
}

let n = 0;
// seed(tag, events, top) -> sid — a fresh seeded session; top overrides top-level fields.
function seed(tag, events, top) {
  const sid = `f3038-${tag}-${++n}`;
  F.seed(sid, events);
  if (top) F.setTop(sid, top);
  return sid;
}

// handler(sid, step, opt) -> {handled, messages, unapplied, fatal} — the reset handler in-process.
// opt: {cfg (default CFG_ON), id (tool_use_id), reason}.
function handler(sid, step, opt) {
  const o = opt || {};
  const h = F.need("hooks/workflow-mark/reset-handler.js", "handle");
  const out = { messages: [], unapplied: [], fatal: [] };
  const ctx = {
    cmd: X.resetCmd(step, o.reason), sessionId: sid, repoCwd: E.REPO, toolCwd: E.REPO,
    pushMessage: (m) => out.messages.push(String(m)), pushUnapplied: (m) => out.unapplied.push(String(m)),
    signalFatal: (m) => out.fatal.push(String(m)),
  };
  if (o.id !== undefined) ctx.toolUseId = o.id;
  out.handled = withConfirmEnv(o.cfg || CFG_ON, () => h(ctx));
  return out;
}
const resets = (sid) => X.ofKind(sid, "reset");

// expectApplied(sid, step, opt, label) — the reset lands as exactly one reset event.
function expectApplied(sid, step, opt, label) {
  const before = resets(sid).length;
  const r = handler(sid, step, opt);
  assert.deepStrictEqual(r.unapplied, [], `${label}: ${r.unapplied.join("\n")}`);
  assert.strictEqual(resets(sid).length, before + 1, `${label}: one reset event`);
  return r;
}
// expectRefused(sid, step, opt, label) -> the joined refusal text; nothing is written.
function expectRefused(sid, step, opt, label) {
  const before = X.events(sid).length;
  const r = handler(sid, step, opt);
  assert.ok(r.unapplied.length > 0, `${label}: refused: ${JSON.stringify(r)}`);
  assert.strictEqual(X.events(sid).length, before, `${label}: nothing written`);
  return r.unapplied.join("\n");
}

const trustedSkip = () => F.need("hooks/workflow-state/trusted-skip.js");
const isTrustedSkip = (sid, step) => F.need("hooks/workflow-state/trusted-skip.js", "isTrustedSkip")(X.events(sid), step);
const planPath = (sid, stage) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${stage}.md`);
const writePlan = (sid, stage) => fs.writeFileSync(planPath(sid, stage), `# ${stage}\n\nfixture plan of ${sid}\n`);

// The review-rounds record of a format, read by the store under test.
const store = () => F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
const recordPath = (sid, format) => store().files(sid, format, { forWrite: true }).record;
let runN = 0;
// rowNow(sid, format, reentry, round) — one well-formed row stamped now (inside the current window).
function rowNow(sid, format, reentry, round) {
  runN += 1;
  const r = {
    schema_version: 2, format, reentry, reentry_cause: reentry ? "reset" : "", round, state_sid: sid, event_seq: 1,
    fingerprint: null, fingerprint_changed: null, verdict: "NEEDS_REVISION", exit: 0, source: "codex",
    run_id: `3038${runN.toString(16).padStart(12, "0")}`, writer_sid: sid, at: new Date().toISOString(),
  };
  fs.appendFileSync(recordPath(sid, format), JSON.stringify(r) + "\n");
}
// breakRecord(sid, format) — a directory where the record file belongs: the read fails with a non-ENOENT error.
function breakRecord(sid, format) {
  const p = recordPath(sid, format);
  fs.rmSync(p, { force: true });
  fs.mkdirSync(p, { recursive: true });
  return p;
}
const fixRecord = (sid, format) => fs.rmSync(recordPath(sid, format), { recursive: true, force: true });

module.exports = {
  X, F, E, CFG_ON, verdict, RECORDED, DECLARED, events3027, seed, handler, resets, expectApplied, expectRefused,
  trustedSkip, isTrustedSkip, planPath, writePlan, store, recordPath, rowNow, breakRecord, fixRecord,
};

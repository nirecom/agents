"use strict";
// Shared fixture of the #2929 TL2 tests (tests/{hooks,bin}/feature-2929-plan-impact-*.js). Not a test
// on its own. The caller runs harness isolate() BEFORE requiring this file.
// Sessions are written at the stream level with real plan files, real hashes and real snapshot
// files, so a reader under test never depends on the writer another file tests.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const X = require("../feature-3143-reentry/fixture");
const { withConfirmEnv } = require("../../lib/confirm-env-fixture");
const M = require("../../lib/workflow-mark-output");
const S = require("./stream");

const { F } = X;
const E = X.env("f2929");
const STAGE = { clarify_intent: "intent", outline: "outline", detail: "detail" };
const RECORD = "hooks/workflow-state/plan-impact/record.js";
const APPROVAL = "hooks/workflow-state/completion-approval.js";

const planPath = (sid, step) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${STAGE[step]}.md`);
const controlDir = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`);
const shaNow = (sid, step) => F.mod(APPROVAL).computeArtifactSha(sid, step);
const snapshotPath = (sid, step, hash) => path.join(controlDir(sid), `plan-confirmed-${step}-${hash || shaNow(sid, step)}.md`);

// writePlan(sid, step, text, issues) — the plan file; the intent carries an issue list.
function writePlan(sid, step, text, issues) {
  const list = step === "clarify_intent" ? `## Issues\n\n${issues || "- #2929"}\n\n` : "";
  fs.writeFileSync(planPath(sid, step), `# ${STAGE[step]}\n\n${list}## Goal\n\n${text}\n`);
}

// batch(sid, events) — events appended with one shared `at`, as one appendEvents call stores them.
function batch(sid, list) {
  const at = F.isoAt(F.raw(sid).events.length + 1);
  F.append(sid, list.map((e) => Object.assign({ at }, e)));
}

function saveSnapshot(sid, step) {
  fs.mkdirSync(controlDir(sid), { recursive: true });
  const ranged = F.mod(APPROVAL).artifactRangeOfBuffer(fs.readFileSync(planPath(sid, step)), step);
  fs.writeFileSync(snapshotPath(sid, step), ranged && ranged.range ? ranged.range : ranged);
}

// confirm(sid, step, text) — write the plan (unless text is undefined), then its confirmed completion.
function confirm(sid, step, text) {
  if (text !== undefined) writePlan(sid, step, text);
  saveSnapshot(sid, step);
  batch(sid, [F.approval(step), F.st(step, "complete"), S.confirmed(step, shaNow(sid, step))]);
}
const complete = (sid, ...steps) => { for (const s of steps) batch(sid, [F.st(s, "complete")]); };
const reset = (sid, to) => batch(sid, F.resetEvents(to, `fixture reset to ${to}`));
const verdict = (sid, by, returnStep, extra) => batch(sid, [S.verdict(by, returnStep, extra)]);

let n = 0;
// planned(tag, opts) — three confirmed plans, then every step before opts.at (default review_tests).
// opts.unconfirmed leaves the plan_confirmed events and snapshots out (a session from before #2929).
function planned(tag, opts) {
  const o = opts || {};
  const sid = `f2929-${tag}-${++n}`;
  F.seed(sid, [F.st("workflow_init", "complete")], { cwd: E.REPO });
  for (const step of F.STEPS.slice(1, F.idx(o.at || "review_tests"))) {
    if (!STAGE[step]) { complete(sid, step); continue; }
    writePlan(sid, step, `${STAGE[step]} v1`);
    if (o.unconfirmed) batch(sid, [F.approval(step), F.st(step, "complete")]);
    else confirm(sid, step);
  }
  return sid;
}
// due(tag, opts) — the intent changed and was confirmed again after the downstream work.
function due(tag, opts) {
  const sid = planned(tag, opts);
  confirm(sid, "clarify_intent", "intent v2");
  return sid;
}
// returning(tag, to, by, opts) — a return verdict is recorded; returned() also performs its reset.
function returning(tag, to, by, opts) {
  const sid = due(tag, opts);
  verdict(sid, by || "agent", to, (opts || {}).verdict);
  return sid;
}
function returned(tag, to, by, opts) {
  const sid = returning(tag, to, by, opts);
  reset(sid, to);
  return sid;
}

// keyOf(sid) — the current group key. Assumed export: planImpactKey(events) -> 8-digit hex.
const keyOf = (sid) => F.need(RECORD, "planImpactKey")(F.raw(sid).events);
const verdictsOf = (sid) => X.ofKind(sid, "plan_impact_verdict");
const confirmsOf = (sid, step) => X.ofKind(sid, "plan_confirmed", step);
// stateOf(sid) — the group state fold.js reads from the stored stream.
const stateOf = (sid) => F.need("hooks/workflow-state/plan-impact/fold.js", "foldPlanImpact")(F.raw(sid).events);
const inConfig = (cfg, fn) => withConfirmEnv(cfg || E.CFG_OFF, fn);

const userCmd = (result, key, reason) =>
  `echo "<<WORKFLOW_PLAN_IMPACT_USER_VERDICT: result=${result} key=${key} reason=${reason}>>"`;

const git = (dir, args) => {
  const r = spawnSync("git", ["-C", dir].concat(args), { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`fixture git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
git(E.REPO, ["config", "core.hooksPath", "/dev/null"]);
git(E.REPO, ["config", "user.name", "fixture"]);
git(E.REPO, ["config", "user.email", "fixture@example.invalid"]);
git(E.REPO, ["commit", "-q", "--allow-empty", "-m", "init"]);

// runGate(sid, command, opts) -> { decision: "approve"|"block", reason } — one real commit gate run.
function runGate(sid, command, opts) {
  const o = opts || {};
  const env = Object.assign(X.childEnv(E, o.cfg), o.env || {});
  const input = JSON.stringify({ session_id: sid, cwd: E.REPO, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
  const args = (o.preload ? ["-r", o.preload] : []).concat(path.join(F.ROOT, "hooks", "workflow-gate.js"));
  const r = spawnSync(process.execPath, args, { input, env, cwd: E.REPO, encoding: "utf8", timeout: 60000 });
  const last = String(r.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "{}";
  if (r.error || r.status !== 0) throw new Error(`gate did not answer: status=${r.status} stderr=${r.stderr}`);
  const out = JSON.parse(last);
  return { decision: out.decision === "block" ? "block" : "approve", reason: String(out.reason || "") };
}

// runNext(sid, opts) -> { status, stdout, stderr, kv } — one next-step run; opts: cfg, preload, extra, cwd.
function runNext(sid, opts) {
  const o = opts || {};
  const args = (o.preload ? ["-r", o.preload] : []).concat(path.join(F.ROOT, "bin", "workflow", "next-step"), o.extra || [], ["--session", sid]);
  const r = spawnSync(process.execPath, args, { cwd: o.cwd || E.REPO, env: X.childEnv(E, o.cfg), encoding: "utf8", timeout: 60000 });
  if (r.error) throw new Error(`next-step did not run: ${r.error.message}`);
  const kv = {};
  for (const line of String(r.stdout).split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) kv[m[1]] = m[2].replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
  }
  return { status: r.status, stdout: String(r.stdout), stderr: String(r.stderr), kv };
}

// breakModule(rel) — a preload file that makes one source module throw when it is loaded.
function breakModule(rel) {
  const p = path.join(E.BASE, `break-${rel.replace(/\W+/g, "-")}.js`);
  const target = F.fwd(path.join(F.ROOT, rel));
  fs.writeFileSync(p, `const M = require("node:module"); const o = M._load;
M._load = function (r, parent, ...a) {
  let f = ""; try { f = M._resolveFilename(r, parent); } catch { return o.call(this, r, parent, ...a); }
  if (f.replace(/\\\\/g, "/").toLowerCase() === ${JSON.stringify(target.toLowerCase())}) throw new Error("fixture: broken shared module");
  return o.call(this, r, parent, ...a);
};\n`);
  return p;
}

// mark(sid, cmd, opts) -> { code, stdout, stderr } — one echo through the real workflow-mark hook.
// opts: preload, plus the bashPayload fields (agentId, exitCode).
function mark(sid, cmd, opts) {
  const env = X.childEnv(E);
  if (opts && opts.preload) env.NODE_OPTIONS = `--require ${F.fwd(opts.preload)}`;
  return M.runMark(M.bashPayload(cmd, Object.assign({ sid, cwd: E.REPO }, opts)), { env, cwd: E.REPO });
}
// userNone(sid, key, reason, opts) — the user's none sent for real, and the one verdict it must add.
function userNone(sid, key, reason, opts) {
  const before = verdictsOf(sid).length;
  assert.strictEqual(M.infoFailure(mark(sid, userCmd("none", key, reason), opts), /PLAN_IMPACT|plan-impact/), null);
  const added = verdictsOf(sid).slice(before);
  assert.deepStrictEqual(added.map((v) => [v.by, v.result, v.key, v.reason]), [["user", "none", key, reason]]);
}
// versionsNow(sid) — the versions a verdict must store: the hash of each confirmed plan.
const versionsNow = (sid) => Object.fromEntries(Object.keys(STAGE).map((s) => [s, shaNow(sid, s)]));
// keyInText(text) — the key of the user sentinel a message shows, as the user would copy it.
function keyInText(text) {
  const m = text.match(/WORKFLOW_PLAN_IMPACT_USER_VERDICT: result=none key=([0-9a-f]{8}) reason=/);
  assert.ok(m, `no key-filled user sentinel: ${text.slice(0, 600)}`);
  return m[1];
}

module.exports = {
  X, F, E, S, STAGE, RECORD, planPath, controlDir, shaNow, snapshotPath, writePlan, saveSnapshot, batch, confirm, complete, reset, verdict,
  planned, due, returning, returned, keyOf, verdictsOf, confirmsOf, stateOf, inConfig, userCmd, git, runGate, runNext, breakModule,
  mark, userNone, versionsNow, keyInText,
};

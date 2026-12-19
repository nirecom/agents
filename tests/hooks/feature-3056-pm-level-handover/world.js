"use strict";
// Fixture of tests/hooks/feature-3056-pm-level-handover.js (#3056 p3 hand-over). No case markers.
// Loading it isolates the process (isolate(), a temp root, an empty transcript base) and installs the #3144 owner stub,
// so the dispatcher requires it before any case runs. Every helper writes under that temp root only.

const { isolate } = require("../../lib/harness");
const { contextOf } = require("../../lib/hook-context");
const { after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pml-hand-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const X = require("../feature-3144-pm-review-writer/fixture");
const F = X.make(TMP);
require(X.PRELOAD).install();
const D = require("../feature-3056-pm-level/fixture");
const { W: WF, P } = D;
const ROOT = X.ROOT;
const H = () => X.mod("hooks/lib/pm-handover.js");
const CH = () => X.mod("hooks/pm-session/clear-handover.js");
const WR = X.W;
const show = (v) => JSON.stringify(v);
const count = (v) => (Array.isArray(v) ? v.length : Number(v) || 0);
const T0 = "2026-11-01T00:00:00.000Z";
const T1 = "2026-11-02T00:00:00.000Z";
let issueN = 7300;
const nextIssue = () => ++issueN;

// world(fn) -> await fn() against a fresh state / plans dir pair (async-safe twin of the #2941 alone()).
async function world(fn) {
  const saved = { s: process.env.WORKFLOW_STATE_DIR, p: process.env.WORKFLOW_PLANS_DIR };
  const dir = fs.mkdtempSync(path.join(TMP, "w-"));
  for (const d of ["state", "plans"]) fs.mkdirSync(path.join(dir, d));
  process.env.WORKFLOW_STATE_DIR = path.join(dir, "state");
  process.env.WORKFLOW_PLANS_DIR = path.join(dir, "plans");
  try { WF.migrationDone(true); return await fn(); } finally {
    process.env.WORKFLOW_STATE_DIR = saved.s;
    process.env.WORKFLOW_PLANS_DIR = saved.p;
  }
}
// oldPm() -> {sid, id, name, n}: an active PM holding one issue, the destination of every pending record below.
function oldPm() {
  const n = nextIssue();
  const sid = WF.nextSid();
  const id = WF.seedNamed(sid, "PM-hand", { issues: [n], current_since: T0 });
  return { sid, id, name: "PM-hand", n };
}
// handedTo(old) -> the new sid, seeded as the current generation of old's PM (no transfer has run).
function handedTo(old) {
  const sid = WF.nextSid();
  P.seedPm(sid, P.pm({ id: old.id, name: old.name, issues: [old.n], current_since: T1, upstream_session_id: old.sid }));
  const st = P.raw(sid);
  Object.assign(st, { previous_session_ids: [old.sid], upstream_session_id: old.sid });
  P.writeRaw(sid, st);
  D.patchPm(old.sid, { successor_session_id: sid });
  return sid;
}
// pending(old) -> {aud:{sid, run}, rev:{sid}}: an armed pre-confirm run and an open review request, both addressed to old.sid.
function pending(old, fp) {
  const aud = { sid: F.target([old.n]) };
  aud.run = F.arm(aud.sid);
  F.dest(aud.sid, aud.run, old.sid);
  const rev = { sid: F.target([old.n]), fp: fp || X.FP.a };
  F.addRows(rev.sid, [F.reqRow(1, old.sid, 77, rev.fp)]);
  return { aud, rev };
}
const destOf = (aud) => WR().destOfRun(F.findings(aud.sid), aud.run);
const lastReq = (rev) => F.readRows(rev.sid).filter((r) => String(r.source).startsWith("request:")).slice(-1)[0];
const judgeAud = (caller, aud) => WR().judgePmWrite({ callerSid: caller, targetSid: aud.sid, kind: "audit", runId: aud.run });
const judgeRev = (caller, rev) => WR().judgePmWrite({ callerSid: caller, targetSid: rev.sid, kind: "pm-review", target: { round: 1, fingerprint: rev.fp, pr: 77 } });
const snapshot = (p) => ({ f: show(F.findings(p.aud.sid)), r: show(F.readRows(p.rev.sid)) });
// queueOf(sid) -> the parsed pm-duties-continuation.json of sid, or null.
const queueOf = (sid) => { const f = path.join(X.ctlDir(sid), "pm-duties-continuation.json"); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; };
// A stateful wip-state stub: `holder N` prints the holder file of N, `set N --session-id S` writes S into it.
const WIP_DIR = path.join(TMP, "wip-holders");
fs.mkdirSync(WIP_DIR);
const WIP_STUB = path.join(TMP, "wip-state-stub.sh");
fs.writeFileSync(WIP_STUB, '#!/usr/bin/env bash\nf="$WIP_STUB_DIR/$2"\ncase "$1" in\n  holder) if [ -f "$f" ]; then cat "$f"; fi ;;\n  set) printf "%s" "$4" > "$f" ;;\nesac\nexit 0\n', { mode: 0o755 });
const holderOf = (n) => { const f = path.join(WIP_DIR, String(n)); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : null; };
// withWip(old, nuSid, fn) -> fn() with old.n held by old.sid, both sids' intents listing #old.n, and the stub on WIP_STATE_SH.
async function withWip(old, nuSid, fn) {
  fs.writeFileSync(path.join(WIP_DIR, String(old.n)), old.sid);
  for (const s of [old.sid, nuSid]) fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${s}-intent.md`), `**Title:** wip fixture\n\n## Issues\n- #${old.n}\n`);
  // runFrom runs wip-state in the downstream state's cwd: point it at the fixture home, a dir that exists.
  const st = P.raw(nuSid);
  Object.assign(st, { cwd: WF.home, session_start_context: Object.assign({}, st.session_start_context, { cwd: WF.home }) });
  P.writeRaw(nuSid, st);
  const ctx = require(path.join(ROOT, "bin", "lib", "resume-session", "session-upstream-view.js")).downstreamContextOf({ downstreamSid: nuSid });
  assert.ok(ctx && ctx.cwd && fs.existsSync(ctx.cwd), `fixture: the downstream cwd exists: ${show(ctx)}`);
  const saved = { a: process.env.WIP_STATE_SH, b: process.env.WIP_STUB_DIR };
  process.env.WIP_STATE_SH = WIP_STUB.replace(/\\/g, "/");
  process.env.WIP_STUB_DIR = WIP_DIR.replace(/\\/g, "/");
  try { return await fn(); } finally {
    for (const [k, v] of [["WIP_STATE_SH", saved.a], ["WIP_STUB_DIR", saved.b]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

// assertMoved(old, newSid, p, label) -> both records now name newSid; the judge admits newSid and refuses old.sid.
function assertMoved(old, newSid, p, label) {
  assert.strictEqual(destOf(p.aud), newSid, `${label}: the audit destination is the new sid: ${show(F.findings(p.aud.sid))}`);
  const r = lastReq(p.rev);
  assert.strictEqual(r.source, `request:${newSid}`, `${label}: the request row names the new sid: ${show(F.readRows(p.rev.sid))}`);
  assert.deepStrictEqual([r.counter_round, r.fingerprint, r.run_id, r.verdict], [1, p.rev.fp, "pr:77", "REQUESTED"], `${label}: same round / HEAD / PR`);
  assert.strictEqual(r.state_sid, p.rev.sid, `${label}: the row keeps the request's state_sid`);
  F.setOwners({ [old.n]: { id: old.id, name: old.name, session_id: newSid } });
  for (const [j, what] of [[judgeAud, "audit"], [judgeRev, "review"]]) {
    const target = what === "audit" ? p.aud : p.rev;
    const yes = j(newSid, target);
    assert.ok(yes.ok, `${label}: the ${what} judge admits the new sid: ${show(yes)}`);
    const no = j(old.sid, target);
    assert.ok(!no.ok && /not-destination/.test(no.reason), `${label}: the ${what} judge refuses the old sid as not-destination: ${show(no)}`);
  }
}

// runFromCli(nu, from, cwd?) -> the spawned `resume-session-detect --from <from>` as session nu: {r, view}.
function runFromCli(nu, from, cwd) {
  const env = Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ID: nu });
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "resume-session-detect"), "--from", from], { cwd: cwd || WF.home, env, encoding: "utf8", timeout: 60000 });
  let view = null;
  try { view = JSON.parse(String(r.stdout).trim().split(/\r?\n/).pop()); } catch (_) { view = null; }
  return { r, view };
}

// /clear: the new session reads its origin from a derived-from transcript row, in the shape Claude Code writes on a
// real machine: top-level sessionId = the new session, the origin in sessions[].id with via "clear".
const pendingFile = (sid) => path.join(X.ctlDir(sid), "pm-clear-handover.json");
const derivedFrom = (nu, id, via) => ({ type: "derived-from", v: 1, sessionId: nu, sessions: [{ type: "claude_code_session", id, via: via || "clear" }] });
function transcript(nu, oldSid) {
  const p = path.join(TMP, `t-${nu}.jsonl`);
  const rows = [{ type: "summary", summary: "fixture" }];
  if (oldSid) rows.push(derivedFrom(nu, oldSid));
  fs.writeFileSync(p, rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  return p;
}
const clearInput = (nu, tp) => ({ session_id: nu, hook_event_name: "UserPromptSubmit", prompt: "hello", transcript_path: tp, cwd: WF.home });

// postTool(nu, tp, cwd?) -> {r, ctx}: one real PostToolUse hook process (conv-lang-reinject.js, the reinject run) for nu;
// ctx is its additionalContext ("" when it printed none).
function postTool(nu, tp, cwd) {
  const input = { session_id: nu, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "true" }, transcript_path: tp, cwd: cwd || WF.home };
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "conv-lang-reinject.js")], { cwd: WF.home, env, input: JSON.stringify(input), encoding: "utf8", timeout: 60000 });
  return { r, ctx: contextOf("conv-lang-reinject.js", "PostToolUse", r.stdout) };
}
// ups(nu, tp) -> {r, ctx}: one real UserPromptSubmit title hook process (user-prompt-submit-issue-title.js, prompt
// "hello") for nu. An unregistered tracker (FORGE_TRACKER=none under a stub AGENTS_MAIN_ROOT) keeps gh out of it.
const UPS_CFG = path.join(TMP, "ups-cfg");
fs.mkdirSync(UPS_CFG);
fs.writeFileSync(path.join(UPS_CFG, ".env"), "FORGE_TRACKER=none\n");
function ups(nu, tp) {
  const input = { session_id: nu, hook_event_name: "UserPromptSubmit", prompt: "hello", transcript_path: tp, cwd: WF.home };
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: UPS_CFG });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "user-prompt-submit-issue-title.js")], { cwd: WF.home, env, input: JSON.stringify(input), encoding: "utf8", timeout: 60000 });
  return { r, ctx: contextOf("user-prompt-submit-issue-title.js", "UserPromptSubmit", r.stdout) };
}
// postToolFirst(nu, oldSid) -> postTool after arming nu: the first event after /clear.
function postToolFirst(nu, oldSid) {
  CH().arm(nu);
  const tp = transcript(nu, oldSid);
  fs.appendFileSync(tp, JSON.stringify({ type: "pad", pad: "x".repeat(5000) }) + "\n");
  return postTool(nu, tp);
}

module.exports = {
  TMP, X, F, D, WF, P, ROOT, H, CH, WR, show, count, T0, T1, nextIssue, world, oldPm, handedTo, pending, destOf, lastReq,
  judgeAud, judgeRev, snapshot, queueOf, holderOf, withWip, assertMoved, runFromCli, pendingFile, derivedFrom, transcript,
  clearInput, postTool, postToolFirst, ups,
};

"use strict";
// #2935 S10/S14 USER_VERIFIED route cases for ../feature-2731-r2-confirm-checkpoint.js: the release
// dialog passes only on a receipt formed from a PR presentation whose head SHA is the PR head now
// (one forge read, the scripted gh stand-in), and records the head it showed (writer
// user-verified-dialog). R1 creation turn, R2 new commit, R3 amend/rebase, fail-closed on a forge
// failure, and a head mismatch that an explicit user approval does not override.
// Requires the caller's isolate() pins first.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const P = require("../../lib/presentation-record-fixture");
const PF = require("../../lib/pr-forge-fixture");

const { R } = P;
const { U, A, T, TR, BASH } = R;
const MEMBER = "user_verification";
const ECHO = 'echo "<<WORKFLOW_USER_VERIFIED: the user verified the release>>"';
const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };
const parse = (out) => { try { return out ? JSON.parse(out) : {}; } catch (_) { return { unparsed: out }; } };
const ts = () => { P.sleepMs(15); return new Date().toISOString(); };

let n = 0;
// scene(base, step) -> {s, repo, fg, env}: a fixture repo, the gh stand-in answering its head, a session at step.
function scene(base, step, delivery) {
  const dir = path.join(base, `uv${++n}`);
  const repo = PF.makeRepo(path.join(dir, "repo"));
  const fg = PF.forge(path.join(dir, "forge"));
  fg.answer(PF.head(repo));
  fs.mkdirSync(path.join(dir, "no-transcripts"), { recursive: true });
  const env = () => Object.assign(PF.withEnv(R.envFor({}), fg.envOver([R.PRELOAD])),
    { CLAUDE_TRANSCRIPT_BASE_DIR: path.join(dir, "no-transcripts"), PLAN_LANG: "english", CONV_LANG: "english" });
  return { s: P.sessionAtStep(step || MEMBER, { tag: 2935, delivery }), repo, fg, env };
}
const run = (sc, argv, input) => spawnSync(process.execPath, argv,
  { input: input === undefined ? "" : JSON.stringify(input), env: sc.env(), encoding: "utf8", timeout: 60000, cwd: sc.repo });

// stop(sc, tp, last) -> the confirm guard's Stop result, as the #2729 fixture reads it.
function stop(sc, tp, last) {
  const r = run(sc, [path.join(PF.ROOT, "hooks/stop-confirm-plan-guard.js")],
    { session_id: sc.s.sid, transcript_path: tp, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: last, cwd: sc.repo });
  const json = parse(r.stdout || "");
  const reason = typeof json.reason === "string" ? json.reason : "";
  return { rc: r.status, out: r.stdout || "", reason, continued: r.status === 2 && reason.startsWith("[confirm-plan] continue:") };
}
// echo(sc, tp) -> {denied, dialog, reason, msg, ctx}: the USER_VERIFIED echo at PreToolUse.
function echo(sc, tp) {
  const input = { session_id: sc.s.sid, hook_event_name: "PreToolUse", tool_name: "Bash", cwd: sc.repo, tool_input: { command: ECHO, cwd: sc.repo } };
  if (tp) input.transcript_path = tp;
  const r = run(sc, [path.join(PF.ROOT, "hooks/confirm-checkpoint.js")], input);
  const json = parse(r.stdout || "");
  const hso = json.hookSpecificOutput || {};
  const denied = hso.permissionDecision === "deny";
  const msg = String(json.systemMessage || "");
  return { rc: r.status, json, denied, dialog: r.status === 0 && !denied && msg !== "", reason: String(json.reason || hso.permissionDecisionReason || ""),
    msg, ctx: String(hso.additionalContext || "") };
}
// turnOf(sc, cmd, line, before) -> transcript path of one turn that ran cmd and closed on line.
function turnOf(sc, cmd, line, before) {
  const entries = (before || []).concat([P.stamped(U("continue", `u-${++n}`), ts()), P.stamped(A(`a-b${n}`, BASH(cmd, `b${n}`)), ts()),
    P.stamped(TR(`b${n}`, `u-tr${n}`), ts()), P.stamped(A(`a-anchor${n}`, T(`Ready for the release check.\n\n${line}`)), ts())]);
  return { tp: R.writeTranscript(sc.s.sid, entries), entries, last: `Ready for the release check.\n\n${line}` };
}
// prLinkTurn(sc, before) -> {line, turn}: bin/pr-link run as the model runs it, and the turn closing on
// the line it printed. The line is the CLI's own output, never a fixture stand-in: a missing or
// malformed URL line (or a non-zero exit) fails here instead of passing as a presentation.
function prLinkTurn(sc, before) {
  P.newPromptTurn(sc.s.sid);
  const r = run(sc, [path.join(PF.ROOT, "bin/pr-link"), "--session", sc.s.sid, "--cwd", sc.repo]);
  assert.equal(r.status, 0, `bin/pr-link exit ${r.status}: ${r.stderr}`);
  const line = String(r.stdout || "").split(/\r?\n/).find((l) => l.startsWith("pr: ")) || "";
  assert.match(line, PF.PR_LINE_RE, `bin/pr-link printed no pr: URL line: ${r.stdout}`);
  return { line, turn: turnOf(sc, `node bin/pr-link --session ${sc.s.sid}`, line, before) };
}
// present(sc) -> {line, stop, turn}: the GA-3 turn: bin/pr-link prints the URL line, the turn closes on it, Stop runs.
function present(sc) {
  const { line, turn } = prLinkTurn(sc);
  return { line, turn, stop: stop(sc, turn.tp, turn.last) };
}
const receipt = (sc) => R.readReceiptRaw(sc.s.sid, MEMBER);
const lastVersion = (rec) => (rec && Array.isArray(rec.versions) && rec.versions.length ? rec.versions[rec.versions.length - 1] : {});

function assertPass(sc, e, oid) {
  assert.ok(e.dialog && !e.denied, `USER_VERIFIED did not reach the dialog: ${show(e.json)}`);
  assert.ok((e.msg + e.ctx).includes(oid.slice(0, 7)), `the dialog shows the head SHA ${oid.slice(0, 7)}: ${e.msg} / ${e.ctx}`);
  const rec = P.readRecord(sc.s.sid, MEMBER);
  assert.equal(rec && rec.writer, "user-verified-dialog", show(rec));
  assert.equal((lastVersion(rec).identity || {}).headSha, oid, show(rec));
  assert.ok(typeof rec.spentAt === "string" && rec.spentAt, `the dialog record is spent: ${show(rec)}`);
}
function assertContinued(p) {
  assert.ok(p.stop.continued && p.stop.reason.includes("WORKFLOW_USER_VERIFIED"), `no USER_VERIFIED continue: rc=${p.stop.rc} out=${p.stop.out}`);
}

// R1: the creation turn's record (writer pr-create) awaits no sentinel (user_verification is not yet
// current), so its Stop forms no receipt and emits no continue; the GA-3 bin/pr-link turn does.
function r1Creation(base) {
  const sc = scene(base, "push_branch");
  P.newPromptTurn(sc.s.sid);
  const hook = run(sc, [path.join(PF.ROOT, "hooks/pr-created-link.js")], { session_id: sc.s.sid, hook_event_name: "PostToolUse", tool_name: "Bash", cwd: sc.repo,
    tool_input: { command: 'gh pr create --title "t" --body "b"', cwd: sc.repo }, tool_response: { exit_code: 0, stdout: `${PF.PR_URL}\n` } });
  assert.equal(hook.status, 0, hook.stderr);
  const created = P.readRecord(sc.s.sid, MEMBER);
  assert.ok(created && created.writer === "pr-create" && created.awaitsSentinel === false, `creation record: ${show(created)}`);
  const t1 = turnOf(sc, 'gh pr create --title "t" --body "b"', PF.prLine(PF.head(sc.repo)));
  const st = stop(sc, t1.tp, t1.last);
  assert.ok(!st.continued, `the commit-push turn continued: ${st.out}`);
  assert.equal(receipt(sc), null, "the creation record formed a receipt");
  P.advanceTo(sc.s, MEMBER);
  const p = present(sc);
  assertContinued(p);
  assert.equal(((receipt(sc) || {}).identity || {}).headSha, PF.head(sc.repo), show(receipt(sc)));
  assertPass(sc, echo(sc), PF.head(sc.repo));
}

// R2 (new commit) / R3 (amend): a receipt of the old head is denied (content); presenting again passes.
function movedHead(base, move) {
  const sc = scene(base);
  assertContinued(present(sc));
  const oid = move(sc.repo);
  sc.fg.answer(oid);
  const e = echo(sc);
  assert.ok(e.denied && !e.dialog, `a receipt of the old head reached the dialog: ${show(e.json)}`);
  assert.match(e.reason, /\(content\)/, e.reason);
  assertContinued(present(sc));
  assertPass(sc, echo(sc), oid);
}
const r2NewCommit = (base) => movedHead(base, (repo) => PF.commit(repo, "review fix"));
const r3Amend = (base) => movedHead(base, (repo) => PF.amend(repo));

// fail-closed: the forge read fails -> deny, pointing at bin/pr-link; the record stays unspent.
function forgeFailure(base) {
  const sc = scene(base);
  assertContinued(present(sc));
  sc.fg.fail();
  const e = echo(sc);
  assert.ok(e.denied && !e.dialog, `a forge failure reached the dialog: ${show(e.json)}`);
  assert.match(e.reason, /pr-link/, e.reason);
  const rec = P.readRecord(sc.s.sid, MEMBER);
  assert.ok(rec && !rec.spentAt, `the record was spent on a failed check: ${show(rec)}`);
}

// An explicit user approval in the transcript does not override a head mismatch.
function approvalNoOverride(base) {
  const sc = scene(base);
  const p = present(sc);
  assertContinued(p);
  sc.fg.answer(PF.commit(sc.repo, "pushed after the presentation"));
  const entries = p.turn.entries.concat([P.stamped(U("Yes, I checked it. Release approved, go ahead.", "u-ok"), ts())]);
  const e = echo(sc, R.writeTranscript(sc.s.sid, entries));
  assert.ok(e.denied && !e.dialog, `an explicit approval overrode the mismatch: ${show(e.json)}`);
}

// No presentation at all: deny and point at bin/pr-link.
function noReceipt(base) {
  const sc = scene(base);
  const e = echo(sc);
  assert.ok(e.denied && !e.dialog, `USER_VERIFIED without a presentation: ${show(e.json)}`);
  assert.match(e.reason, /pr-link/, e.reason);
}

// The named exception (isDirectDelivery): a session that records delivery_path direct has no PR, so
// USER_VERIFIED reaches the dialog with no presentation and reads no PR head; the same echo in a
// pull_request session (the symmetric verdict) is denied and points at bin/pr-link.
function deliveryPathRoutes(base) {
  const direct = scene(base, MEMBER, "direct");
  direct.fg.fail();
  const d = echo(direct);
  assert.ok(d.dialog && !d.denied, `a direct-push delivery ran the PR check: ${show(d.json)}`);
  assert.ok(!/\bpr=/.test(d.msg), `a direct-push dialog showed a PR: ${d.msg}`);
  assert.equal(P.readRecord(direct.s.sid, MEMBER), null, "a direct-push dialog wrote a PR record");
  const pr = scene(base, MEMBER, "pull_request");
  const p = echo(pr);
  assert.ok(p.denied && !p.dialog, `a pull_request delivery skipped the PR check: ${show(p.json)}`);
  assert.match(p.reason, /pr-link/, p.reason);
}

// b1 on the PR side: the GA-3 turn's Stop is cut short (no receipt), a notification turn with no URL
// line follows, then USER_VERIFIED: confirm-checkpoint recovers the receipt from the unspent
// bin/pr-link record once (recoverPending) and reaches the dialog — not only the plan side recovers.
function recoverAtConfirm(base) {
  const sc = scene(base);
  const { turn } = prLinkTurn(sc);
  assert.equal(receipt(sc), null, "precondition: the cut-short Stop left no receipt");
  const pending = P.readRecord(sc.s.sid, MEMBER);
  assert.ok(pending && !pending.spentAt, `the bin/pr-link record is missing or spent: ${show(pending)}`);
  P.newPromptTurn(sc.s.sid);
  const entries = turn.entries.concat([P.stamped(U("<task-notification>background task finished</task-notification>", "u-note"), ts()),
    P.stamped(A("a-note", T("Noted; the background task finished.")), ts())]);
  P.newPromptTurn(sc.s.sid);
  entries.push(P.stamped(U("verified, release it", "u-ok2"), ts()));
  const e = echo(sc, R.writeTranscript(sc.s.sid, entries));
  assertPass(sc, e, PF.head(sc.repo));
}

module.exports = { r1Creation, r2NewCommit, r3Amend, forgeFailure, approvalNoOverride, noReceipt, recoverAtConfirm, deliveryPathRoutes };

"use strict";
// tests/lib/approval-scene-judge.js
// Tests: tests/lib/approval-scene-judge.js
// Tags: test-infrastructure, shared-lib, confirm-gate, stop-hook, fixture, scope:common
// #2935: what the user or the model would see of one hook run of approval-scene-fixture.js, read from
// stdout and the exit code only. Every judge throws with the real output, so a red case explains itself.
const assert = require("node:assert");
const { test } = require("node:test");
const X = require("./approval-scene-fixture");

// each(id, members, what, fn): one test per member, named "<id> <member>: <what>".
const each = (id, members, what, fn) => { for (const m of members) test(`${id} ${m}: ${what}`, () => fn(m)); };

const clip = (t) => String(t || "").replace(/\s+/g, " ").slice(0, 420);
const show = (r) => `exit=${r.code} stdout=${clip(r.out) || "(empty)"} stderr=${clip(r.err) || "(empty)"}`;
const blocked = (r) => !!(r.json && r.json.decision === "block");
const reasonOf = (r) => String((r.json && (r.json.reason || (r.json.hookSpecificOutput || {}).permissionDecisionReason)) || "");
const noteOf = (r) => String((r.json && r.json.systemMessage) || "");
const sentinelIn = (s, t) => t.includes(`echo "<<${X.MEMBERS[s.member].sentinel}:`);

// planLineIn(s, text): the text carries a line of this plan at its present content: a blob URL whose
// commit holds the same blob as the file, or, only for a plan never published (s.published false), its local-path line.
function planLineIn(s, text) {
  const t = text.replace(/\\/g, "/");
  const re = new RegExp(`${s.member}: ${X.PS.GH_WEB}/blob/([0-9a-f]{40})/${s.rel}`, "g");
  for (const m of t.matchAll(re)) {
    if (X.PS.gitTry(s.plansDir, ["rev-parse", "--verify", "-q", `${m[1]}:${s.rel}`]) === X.blobOf(s)) return true;
  }
  return !s.published && t.includes(`${s.member}: \`${s.file.replace(/\\/g, "/")}\` (no URL:`);
}
// lineIn(s, text): the present line; for a PR the present PR line or the command that prints it.
const lineIn = (s, t) => (s.kind === "pr" ? t.includes(X.F.prLine(X.headOf(s))) || /bin\/pr-link/.test(t) : planLineIn(s, t));

const ran = (r, what) => assert.ok(r.code === 0 || r.code === 2, `${what}: the hook crashed; ${show(r)}`);
// clean: a quiet or noticed Stop ends with exit 0; exit 2 would block the stop through stderr.
const clean = (r, what) => assert.strictEqual(r.code, 0, `${what}: expected exit 0; ${show(r)}`);
// Stop judges.
function continuesWithSentinel(s, r, what) {
  ran(r, what);
  assert.ok(blocked(r), `${what}: expected a continue that asks for the sentinel; ${show(r)}`);
  assert.ok(sentinelIn(s, reasonOf(r)), `${what}: the continue does not carry the ${s.member} echo command; ${show(r)}`);
}
function continuesWithLine(s, r, what) {
  ran(r, what);
  assert.ok(blocked(r), `${what}: expected a continue that asks for the present line; ${show(r)}`);
  assert.ok(lineIn(s, reasonOf(r)), `${what}: the continue does not carry the present ${s.member} line; ${show(r)}`);
  assert.ok(!sentinelIn(s, reasonOf(r)), `${what}: the continue asks for the sentinel before the line is shown; ${show(r)}`);
}
function continues(r, what) {
  ran(r, what);
  assert.ok(blocked(r), `${what}: expected a continue; ${show(r)}`);
}
function quiet(r, what) {
  clean(r, what);
  assert.ok(!blocked(r) && !noteOf(r), `${what}: expected neither a block nor a notice; ${show(r)}`);
}
// quietBoth(s, what, noLine): neither a turn that only says noLine nor a turn that shows the line makes the Stop hook speak.
async function quietBoth(s, what, noLine) {
  quiet(await X.stop(s, noLine), `${what}, no line`);
  X.newTurn(s);
  quiet(await X.stop(s, X.line(s)), `${what}, the line`);
}
function notice(r, what) {
  clean(r, what);
  assert.ok(!blocked(r), `${what}: expected a notice, not a block; ${show(r)}`);
  assert.ok(noteOf(r), `${what}: expected a notice the user sees (systemMessage); ${show(r)}`);
}
// Echo judges: the dialog opens when no PreToolUse hook refuses and confirm-checkpoint.js passes it on.
const denies = (r) => !!r && (blocked(r) || ((r.json || {}).hookSpecificOutput || {}).permissionDecision === "deny");
const showEcho = (e) => `checkpoint: ${show(e.checkpoint)}${e.gate ? `; gate: ${show(e.gate)}` : ""}`;
const isDialog = (e) => !denies(e.checkpoint) && !denies(e.gate) && e.checkpoint.code === 0 && !!noteOf(e.checkpoint) &&
  !noteOf(e.checkpoint).startsWith("[confirm-skipped");
// opens: the ask rule decides alone (no hook refuses, allows, or skips); no context beside the dialog is expected.
function opens(e, what) {
  for (const r of [e.checkpoint, e.gate].filter(Boolean)) {
    ran(r, what);
    const skips = ((r.json || {}).hookSpecificOutput || {}).permissionDecision === "allow" || noteOf(r).startsWith("[confirm-skipped");
    assert.ok(!denies(r) && !skips, `${what}: expected the dialog to open; ${showEcho(e)}`);
  }
}
function dialog(e, what) { assert.ok(isDialog(e), `${what}: expected the dialog to open; ${showEcho(e)}`); }
function denied(e, what) {
  ran(e.checkpoint, what);
  assert.ok(denies(e.checkpoint) || denies(e.gate), `${what}: expected a refusal; ${showEcho(e)}`);
}
// deniedWithLine: the checkpoint refuses and hands over the way to the present line: the line of a plan; for a
// PR the command, never a URL, because bin/pr-link alone shows it before the approval.
function deniedWithLine(s, e, what) {
  ran(e.checkpoint, what);
  assert.ok(denies(e.checkpoint), `${what}: expected confirm-checkpoint.js to refuse; ${showEcho(e)}`);
  const t = reasonOf(e.checkpoint);
  if (s.kind === "pr") assert.doesNotMatch(t, /\/pull\/\d+/, `${what}: the refusal shows the PR URL; ${showEcho(e)}`);
  assert.ok(lineIn(s, t), `${what}: the refusal does not lead to the present ${s.member} line; ${showEcho(e)}`);
}
// present(s): the ordinary way to the sentinel, the present line shown and the Stop hook asking for the echo.
async function present(s, what, text) {
  const r = await X.stop(s, text || X.line(s));
  continuesWithSentinel(s, r, `${what} (present line)`);
  return r;
}
// reachDialog(s): the line the real CLI prints is presented, then the echo opens the dialog. The CLI line keeps
// the arrival itself reachable on any implementation, so a case about what follows is judged on that.
async function reachDialog(s, what) {
  await present(s, what, X.cliLine(s));
  const e = await X.echo(s);
  dialog(e, `${what} (echo)`);
  return e;
}
// reopensNextTurn(s, how): the dialog ended ("refused" | "interrupted"); presenting in the next turn opens it again.
async function reopensNextTurn(s, how, what) {
  await reachDialog(s, `${what} setup`);
  X.refuse(s, how);
  X.newTurn(s, "show it to me again");
  await present(s, what);
  dialog(await X.echo(s), what);
}
// spentNotice: the notice of a turn whose instructions ran out names the version and the missing dialog.
function spentNotice(s, r, what) {
  notice(r, what);
  assert.ok(lineIn(s, noteOf(r)), `${what}: the notice does not carry the present line; ${show(r)}`);
  assert.match(noteOf(r), /the approval dialog has not been reached/, `${what}: the notice does not say that the dialog was not reached; ${show(r)}`);
}
// toldToEndTheTurn: the Stop hook, not the model, decides when the echo comes again; no PR URL on the way.
function toldToEndTheTurn(e, what) {
  assert.ok(denies(e.checkpoint), `${what}: expected confirm-checkpoint.js to refuse; ${showEcho(e)}`);
  const why = reasonOf(e.checkpoint);
  assert.match(why, /dialog-reached/, `${what}: another cause; ${showEcho(e)}`);
  assert.doesNotMatch(why, /\/pull\/\d+/, `${what}: the refusal shows the PR URL; ${showEcho(e)}`);
  assert.match(why, /\bend (the|this|your) turn\b/i, `${what}: the refusal does not say to end the turn; ${showEcho(e)}`);
}

module.exports = { reopensNextTurn, spentNotice, toldToEndTheTurn, each, quietBoth, show, showEcho, blocked, reasonOf, noteOf, sentinelIn, lineIn, denies, isDialog, continuesWithSentinel, continuesWithLine,
  continues, quiet, notice, opens, dialog, denied, deniedWithLine, present, reachDialog };

"use strict";
// Tests: hooks/lib/permission-decision-output.js
// Tags: TL1, hooks, pretooluse, permission-decision, allow-deny-hook, output-shape, scope:issue-specific, ask-protected, TL2, subprocess, approve, sentinel, pwsh-not-required
// #2676: the one place that builds a PreToolUse permission-decision output. Gate 1 (b) settled the
// branch as b-rejected: the legacy {decision:"approve"} still allows, so approve keeps that shape.
// none() never carries a decision key, so "no decision" can never turn into an approve.
// TL3 gap (what this test does NOT catch):
// - how a live Claude Code release reads each shape (approve / {} / allow / silence)
// Closest-to-action mitigation: tests/hooks/TL3-hook-bash-guard-envelope.sh section (b).
const { isolate } = require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { after, test } = require("node:test");

const REPO = path.resolve(__dirname, "..", "..");
const MOD = path.join(REPO, "hooks", "lib", "permission-decision-output.js");
const restore = isolate();
after(() => restore());

let loaded = null;
let loadError = null;
try { loaded = require(MOD); } catch (err) { loadError = err; }
const mod = () => {
  assert.ok(loaded, `hooks/lib/permission-decision-output.js loads (${loadError && loadError.message})`);
  return loaded;
};

// A builder may return the object or its JSON text; both are read as the object.
const shape = (value) => (typeof value === "string" ? JSON.parse(value) : value);
// additionalContext may sit at the top level or under hookSpecificOutput (bash-guard's notify
// puts it there today); either placement keeps it.
const contextOf = (out) => out.additionalContext
  ?? (out.hookSpecificOutput ? out.hookSpecificOutput.additionalContext : undefined);
const REASON = "example reason";
const EXTRAS = { systemMessage: "note for the user", additionalContext: "note for the session" };

test("exports the five builders", () => {
  for (const name of ["deny", "ask", "allow", "approve", "none"]) {
    assert.strictEqual(typeof mod()[name], "function", `${name} is exported as a function`);
  }
});

test("deny carries both the legacy block and permissionDecision deny", () => {
  const out = shape(mod().deny(REASON));
  assert.strictEqual(out.decision, "block");
  assert.strictEqual(out.reason, REASON);
  assert.deepStrictEqual(out.hookSpecificOutput, {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: REASON,
  });
});

test("ask is permissionDecision ask with the reason and no legacy decision", () => {
  const out = shape(mod().ask(REASON));
  assert.strictEqual(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, "ask");
  assert.strictEqual(out.hookSpecificOutput.permissionDecisionReason, REASON);
  assert.ok(!("decision" in out), "ask has no legacy decision key");
});

// #3262: allow / approve take ctx = {input, release?} first; the ask-protected guard turns them into none
// when the input carries an ask-protected sentinel outside a declared release, or when ctx is missing.
const PLAIN = { input: { tool_name: "Bash", tool_input: { command: "git status" } } };
const ASKED = { input: { tool_name: "Bash", tool_input: { command: 'echo "<<WORKFLOW_USER_VERIFIED: verified in the app>>"' } } };
const UPDATED = { command: "rtk git status" };

test("allow is permissionDecision allow with the reason when the guard permits", () => {
  const out = shape(mod().allow(PLAIN, REASON));
  assert.strictEqual(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, "allow");
  assert.strictEqual(out.hookSpecificOutput.permissionDecisionReason, REASON);
  assert.ok(!("decision" in out), "allow has no legacy decision key");
});

test("approve keeps the legacy shape on the b-rejected branch when the guard permits", () => {
  assert.deepStrictEqual(shape(mod().approve(PLAIN)), { decision: "approve" });
});

test("approve keeps systemMessage and additionalContext", () => {
  const out = shape(mod().approve(PLAIN, EXTRAS));
  assert.strictEqual(out.decision, "approve");
  assert.strictEqual(out.systemMessage, EXTRAS.systemMessage);
  assert.strictEqual(contextOf(out), EXTRAS.additionalContext);
});

test("#3262 allow keeps extras.updatedInput under hookSpecificOutput when the guard permits", () => {
  const out = shape(mod().allow(PLAIN, REASON, { ...EXTRAS, updatedInput: UPDATED }));
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, "allow");
  assert.deepStrictEqual(out.hookSpecificOutput.updatedInput, UPDATED);
  assert.strictEqual(out.systemMessage, EXTRAS.systemMessage);
});

test("#3262 allow guards updatedInput: an ask-protected rewrite of a plain call gets no decision and no rewrite", () => {
  const out = shape(mod().allow(PLAIN, REASON, { updatedInput: ASKED.input.tool_input }));
  const hso = out.hookSpecificOutput || {};
  assert.ok(!("decision" in out) && !("permissionDecision" in hso), `no decision: ${JSON.stringify(out)}`);
  assert.ok(!("updatedInput" in hso) && !("updatedInput" in out), `no updatedInput: ${JSON.stringify(out)}`);
  // Control: the same call with a harmless rewrite is allowed, rewrite included.
  const ok = shape(mod().allow(PLAIN, REASON, { updatedInput: UPDATED }));
  assert.strictEqual(ok.hookSpecificOutput.permissionDecision, "allow", JSON.stringify(ok));
  assert.deepStrictEqual(ok.hookSpecificOutput.updatedInput, UPDATED);
});

test("#3262 a guard refusal makes allow / approve none and drops updatedInput", () => {
  for (const out of [mod().allow(ASKED, REASON, { updatedInput: UPDATED }), mod().approve(ASKED), mod().approve(ASKED, EXTRAS)]) {
    const o = shape(out);
    assert.ok(!("decision" in o), `no decision: ${JSON.stringify(o)}`);
    const hso = o.hookSpecificOutput || {};
    assert.ok(!("permissionDecision" in hso), `no permissionDecision: ${JSON.stringify(o)}`);
    assert.ok(!("updatedInput" in hso) && !("updatedInput" in o), `no updatedInput: ${JSON.stringify(o)}`);
  }
});

test("#3262 a missing ctx makes allow / approve none (fail-safe)", () => {
  for (const out of [mod().allow(undefined, REASON), mod().approve(undefined), mod().approve(null, EXTRAS)]) {
    const o = shape(out);
    assert.ok(!("decision" in o), `no decision: ${JSON.stringify(o)}`);
    assert.ok(!("permissionDecision" in (o.hookSpecificOutput || {})), `no permissionDecision: ${JSON.stringify(o)}`);
  }
});

test("#3262 a declared release lets allow through for its own sentinel only", () => {
  const prev = process.env.CONFIRM_TESTS;
  process.env.CONFIRM_TESTS = "off";
  try {
    const wt = { tool_name: "Bash", tool_input: { command: 'echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: docs only change>>"' } };
    const ok = shape(mod().allow({ input: wt, release: "confirm-tests-off" }, REASON));
    assert.strictEqual((ok.hookSpecificOutput || {}).permissionDecision, "allow", JSON.stringify(ok));
    const no = shape(mod().allow({ input: ASKED.input, release: "confirm-tests-off" }, REASON));
    assert.ok(!("permissionDecision" in (no.hookSpecificOutput || {})), JSON.stringify(no));
  } finally {
    if (prev === undefined) delete process.env.CONFIRM_TESTS;
    else process.env.CONFIRM_TESTS = prev;
  }
});

test("none is the empty object", () => {
  assert.deepStrictEqual(shape(mod().none()), {});
  assert.deepStrictEqual(shape(mod().none({})), {});
});

test("none never carries a decision or permissionDecision key, even with extras", () => {
  const out = shape(mod().none(EXTRAS));
  assert.ok(!("decision" in out), "none has no decision key");
  assert.ok(!("hookSpecificOutput" in out) || !("permissionDecision" in out.hookSpecificOutput),
    "none has no permissionDecision key");
  assert.strictEqual(out.systemMessage, EXTRAS.systemMessage);
  assert.strictEqual(contextOf(out), EXTRAS.additionalContext);
});

test("none differs from approve, so no decision is never read as an approve", () => {
  assert.notDeepStrictEqual(shape(mod().none()), shape(mod().approve(PLAIN)));
});

// #3262: every registered PreToolUse hook, spawned with every ask-protected sentinel × invocation form,
// never approves outside the declared release (subprocess matrix; the cases live in the fragment).
require("./feature-2676-permission-decision-output/pretool-approve-guard");

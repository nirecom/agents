"use strict";
// Refusal next-action cases of tests/hooks/feature-2941-pm-writer.js (#3152, #3205). No case markers.
// Every /pm-add and /pm-init refusal ends with forge-failure.js nextActionOf(reason): a reason retrying cannot fix
// (NOT_RETRYABLE) never tells the user to retry when the forge is back. #3205 retired the pm field, so the forge
// read is the overlap check's ancestor chains (deps.fetchAncestorChains); two adds force that read even alone.
const assert = require("node:assert");
const { test } = require("node:test");
const W = require("./fixture");
const X = require("../../lib/pm-s3-fixture");
const { P } = W;

const OLD_RETRY = /retry when the forge is back/i;
const nextActionOf = (reason) => {
  const F = P.load("bin/lib/forge-failure.js");
  assert.strictEqual(typeof F.nextActionOf, "function", "bin/lib/forge-failure.js does not export nextActionOf (#3152)");
  const s = F.nextActionOf(reason);
  assert.ok(typeof s === "string" && s.length > 0, `nextActionOf(${reason}) is empty`);
  return s;
};

// addWith(nums, deps) -> {r, before, after}: /pm-add of nums by a PM alone in its state dir (no other PM).
function addWith(nums, deps) {
  return W.alone(() => {
    const sid = W.nextSid();
    const tag = W.nextTag("PM-na");
    W.seedNamed(sid, tag, { issues: [] });
    const before = P.readPm(sid);
    const r = X.write(sid, P.wrapped("pm-add", `${nums.map((n) => `#${n}`).join(" ")} next action`), deps);
    return { r, before, after: P.readPm(sid) };
  });
}
// assertNextAction(x, reason, notRetryable) — the refusal carries nextActionOf(reason) and leaves the PM state alone.
function assertNextAction(x, reason, notRetryable) {
  W.assertBlocked(x.r);
  assert.ok(x.r.block.includes(nextActionOf(reason)), `refusal lacks nextActionOf(${reason}): ${W.brief(x.r)}`);
  assert.ok(x.r.block.includes(reason), `refusal lacks the reason ${reason}: ${W.brief(x.r)}`);
  if (notRetryable) assert.doesNotMatch(x.r.block, OLD_RETRY, `a ${reason} refusal still asks for a retry: ${W.brief(x.r)}`);
  assert.doesNotMatch(x.r.block, /undefined/, `a ${reason} refusal names undefined: ${W.brief(x.r)}`);
  assert.deepStrictEqual(x.after, x.before, "a refused add changed the PM state");
}
// failing(reason) -> a fetchAncestorChains whose whole call fails with reason (no reason when reason is null).
const failing = (reason) => () => (reason ? { ok: false, reason } : { ok: false });
// oneBad(reason) -> a fetchAncestorChains that reads every ref but fails the first one with reason (absent when null).
const oneBad = (reason) => (refs) => ({ ok: true, results: Object.fromEntries(refs.map((r, i) => [X.refKey(r),
  i === 0 ? (reason ? { ok: false, reason } : undefined) : { ok: true, chain: [] }]).filter((e) => e[1])) });

function nextAction() {
  for (const reason of ["sub-issue-depth-cap", "issue_not_found", "repo-unknown"]) {
    test(`N1 /pm-add whose ancestor read fails with ${reason} (not retryable): the refusal gives nextActionOf, no retry advice`, () => {
      assertNextAction(addWith([8601, 8602], { fetchAncestorChains: failing(reason) }), reason, true);
    });
  }
  test("N3 /pm-add whose read is ok but one issue's chain fails with sub-issue-depth-cap: nextActionOf, no retry advice", () => {
    const x = addWith([8621, 8622], { fetchAncestorChains: oneBad("sub-issue-depth-cap") });
    assertNextAction(x, "sub-issue-depth-cap", true);
    assert.doesNotMatch(x.r.block, new RegExp(String.fromCharCode(0x518d, 0x8a66, 0x884c)), W.brief(x.r));
  });
  test("N2 /pm-add whose ancestor read times out: the refusal gives nextActionOf(timeout)", () => {
    assertNextAction(addWith([8611, 8612], { fetchAncestorChains: failing("timeout") }), "timeout", false);
  });
  // N6: a missing reason falls back as ancestry.js does: gh_exec_failed (whole call), issue_not_found (one chain).
  const missing = [
    ["the whole read has no reason", "gh_exec_failed", failing(null)],
    ["one issue's chain is absent", "issue_not_found", oneBad(null)],
  ];
  for (const [label, reason, fetchAncestorChains] of missing) {
    test(`N6 /pm-add whose ancestor read fails and ${label}: the refusal gives nextActionOf(${reason})`, () => {
      assertNextAction(addWith([8651, 8652], { fetchAncestorChains }), reason, false);
    });
  }
  test("N7 /pm-init whose ancestor read fails with sub-issue-depth-cap: the refusal gives nextActionOf, the PM is not created", () => {
    W.alone(() => {
      const sid = W.nextSid();
      P.seedState(sid);
      const deps = { fetchAncestorChains: failing("sub-issue-depth-cap") };
      const r = X.write(sid, P.wrapped("pm-init", `${W.nextTag("PM-nai")} #8661 #8662 next action`), deps);
      assertNextAction({ r, before: undefined, after: P.readPm(sid) }, "sub-issue-depth-cap", true);
    });
  });
}

module.exports = { nextAction };

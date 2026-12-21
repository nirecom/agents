#!/usr/bin/env node
// tests/hooks/feature-2935-presentation-members.js
// Tests: hooks/lib/presentation-members.js, hooks/lib/sentinel-patterns/ask-protected.js
// Tags: TL2, hooks, sentinel, presentation-member, ask-protected, confirm-gate, scope:issue-specific
// TL3 gap: the permission dialog the real host opens for each echo; mitigated by
// bin/check-verification-gate.sh (category: hook-registration).
// #2935: the four members that wait for an approval pair one-to-one with the ASK_PROTECTED entries
// that carry `presents`; every other entry has no such key.
"use strict";

const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => restore());

const { MEMBERS, sentinelOf } = require("../../hooks/lib/presentation-members");
const { ASK_PROTECTED } = require("../../hooks/lib/sentinel-patterns/ask-protected");

const SENTINEL_OF = {
  intent: "CONFIRM_INTENT", outline: "CONFIRM_OUTLINE", detail: "CONFIRM_DETAIL", user_verification: "USER_VERIFIED",
};

caseBegin("members-match-ask-protected-presents", "hooks/lib/presentation-members.js");
test("each member names its sentinel, and nothing else does", () => {
  assert.deepEqual([...MEMBERS].sort(), Object.keys(SENTINEL_OF).sort());
  for (const [member, name] of Object.entries(SENTINEL_OF)) assert.equal(sentinelOf(member), name, member);
  for (const other of ["clarify_intent", "write_tests", "", "USER_VERIFIED"]) assert.equal(sentinelOf(other), null, other);
});
caseEnd();

caseBegin("presents-entry-contract", "hooks/lib/sentinel-patterns/ask-protected.js");
test("ASK_PROTECTED entries are frozen {name, prefix} with a bare name", () => {
  assert.ok(Array.isArray(ASK_PROTECTED) && ASK_PROTECTED.length > 0);
  for (const e of ASK_PROTECTED) {
    assert.equal(typeof e.name, "string", JSON.stringify(e));
    assert.ok(!e.name.startsWith("WORKFLOW_"), e.name);
    assert.equal(typeof e.prefix, "boolean", e.name);
    assert.ok(Object.isFrozen(e), e.name);
  }
});
test("`presents` sits on exactly the four member entries, each a full-name match", () => {
  const presenting = ASK_PROTECTED.filter((e) => Object.prototype.hasOwnProperty.call(e, "presents"));
  const pairs = Object.fromEntries(presenting.map((e) => [e.presents, e.name]));
  assert.deepEqual(pairs, SENTINEL_OF);
  assert.equal(presenting.length, 4);
  for (const e of presenting) assert.equal(e.prefix, false, e.name);
});
caseEnd();

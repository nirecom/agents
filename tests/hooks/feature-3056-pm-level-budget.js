"use strict";
// tests/hooks/feature-3056-pm-level-budget.js
// Tests: hooks/pm-session/promote.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, hook-budget
// #3056 plan step 9 (i) and (iii): /pm-promote --all over 50 PMs (explicit records, marks and losing records mixed)
// ends before the budget's checkDeadline; with the check deadline already spent, the promote stops as a
// failure before the hook deadline and writes no own record.
// TL3 gap: plan step 9 (ii), the real-clock medians on the development host (N = 1, 5, 20, 50), is measured by hand
// and recorded in the PR body; it is not asserted here.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-budget-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { P, rec, seed, world, promote, ok, refused, pml2Raw, winner } = F;
const budgetMod = () => require(path.join(P.ROOT, "hooks", "pm-session", "budget.js"));

// crowd(n) -> n other PMs: every third an explicit pair that loses, every third a mark, the rest a fresh record.
function crowd(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 3;
    const r = kind === 0 ? rec({ "o/x": i + 1, [`o/b${i}`]: i + 1 }) : kind === 1 ? rec({}, [i + 1, [`o/b${i}`]]) : rec({ [`o/b${i}`]: i + 2 });
    out.push(seed(`PM-n${i}`, r));
  }
  return out;
}

test("B1 (i) /pm-promote --all over 50 PMs ends before checkDeadline", () => world(() => {
  const others = crowd(50);
  const c = seed("PM-c");
  const startedAt = Date.now();
  const budget = budgetMod().createHookBudget({ startedAt });
  const r = promote(c.sid, "--all", { budget });
  const end = Date.now();
  ok(r);
  assert.ok(end < budget.checkDeadline(), `took ${end - startedAt}ms, past checkDeadline ${budget.checkDeadline() - startedAt}ms`);
  for (const o of others) assert.strictEqual(pml2Raw(o.sid), undefined, o.name);
  assert.strictEqual(winner("o/x"), c.id);
}));

test("B2 (iii) a spent check deadline stops the promote as a failure before the hook deadline; no own record", () => world(() => {
  const others = crowd(6);
  const c = seed("PM-c");
  // A virtual start 5200 ms ago: checkDeadline (start + 5100) has passed, the hook deadline (start + 9000) has not.
  const startedAt = Date.now() - 5200;
  const budget = budgetMod().createHookBudget({ startedAt, now: Date.now });
  const before = others.map((o) => pml2Raw(o.sid));
  const r = promote(c.sid, "--all", { budget });
  const end = Date.now();
  refused(r, /\/pm-promote/);
  assert.ok(end < budget.hookDeadlineAt, `ran ${end - budget.hookDeadlineAt}ms past the hook deadline`);
  assert.strictEqual(pml2Raw(c.sid), undefined);
  const stripped = others.filter((o, i) => JSON.stringify(pml2Raw(o.sid)) !== JSON.stringify(before[i]) && F.notices(o.sid).length > 0);
  assert.strictEqual(stripped.length, 0, `a write went out after the deadline: ${stripped.map((o) => o.name)}`);
}));

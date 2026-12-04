"use strict";
// tests/hooks/feat-pm-hook-budget.js
// Tests: hooks/pm-session/budget.js, hooks/pm-session/writer.js, hooks/user-prompt-submit-issue-title/title.js, hooks/pm-session/rename.js, hooks/pm-session/inherit.js
// Tags: TL2, scope:common, pm-session, user-prompt-submit, forge, budget
// #3152: one UserPromptSubmit hook run fits its 10 s timeout. budget.js owns the stage limits; the sum is
// checked against settings.json, and every PM command runs end to end through title.js respond with each
// forge call slowed to 400 / 900 ms on a virtual clock (./feat-pm-hook-budget/world.js), no real gh spawned.
// Also: the refusal wording of the three time-outs (budget-exhausted, timeout, spawn-failed) per command, the
// PM lock wait capped by the budget's left(); /pm-remove and /pm-rename need no forge call (#3205).
// TL3 gap: the real hook process (node start-up, module load, stdout) and the real gh's latency are not
// observed here; SAFETY_MARGIN_MS stands for them, and the Windows run of /pm-add is the user-verified check.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-hook-budget-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); try { fs.rmSync(neutral, { recursive: true, force: true }); } catch (_) { /* held by the OS */ } restore(); });

// world.js (through scenario.js) wraps child_process before any hook module loads.
const S = require("./feat-pm-hook-budget/scenario");
const { createWorld } = require("./feat-pm-hook-budget/world");
const { P, G } = S;

// The test's own model of one gh call (plan): a typical answer and the spawn overhead around it.
const GH_TYPICAL_MS = 900;
const SPAWN_SLACK_MS = 200;

caseBegin("hook-budget-sum-reconciles", "hooks/pm-session/budget.js");
test("H1 settings.json gives the title hook the timeout budget.js plans for", () => {
  const B = S.budgetMod();
  const st = JSON.parse(fs.readFileSync(path.join(P.ROOT, "settings.json"), "utf8"));
  const hooks = [].concat(...(st.hooks.UserPromptSubmit || []).map((g) => g.hooks || []));
  const h = hooks.find((x) => /user-prompt-submit-issue-title\.js/.test(String(x.command)));
  assert.ok(h, "no UserPromptSubmit hook runs user-prompt-submit-issue-title.js");
  assert.strictEqual(h.timeout * 1000, B.HOOK_TIMEOUT_MS);
});
// #3205 retired the PM field write and its card stage: the check runs to PM_ADD_CHECK_MS after the start, then the inbox.
test("H2 the reserved stages plus the check minimum and the margin fit the hook timeout", () => {
  const B = S.budgetMod();
  const { PM_LOCK_WAIT_MS } = P.load("hooks/pm-session/pm-lock.js");
  const { ORIGIN_TIMEOUT_MS } = P.load("bin/lib/forge-kind.js");
  for (const [k, v] of Object.entries({ PM_LOCK_WAIT_MS, ORIGIN_TIMEOUT_MS, PM_ADD_CHECK_MS: B.PM_ADD_CHECK_MS })) assert.ok(Number.isFinite(v) && v > 0, `${k} is not exported as a number`);
  const beforeCheck = PM_LOCK_WAIT_MS + ORIGIN_TIMEOUT_MS;
  assert.ok(beforeCheck + B.CHECK_MIN_MS <= B.PM_ADD_CHECK_MS, `lock wait + origin ${beforeCheck} + check ${B.CHECK_MIN_MS} > PM_ADD_CHECK_MS ${B.PM_ADD_CHECK_MS}`);
  const total = B.PM_ADD_CHECK_MS + B.INBOX_MS + B.SAFETY_MARGIN_MS;
  assert.ok(total <= B.HOOK_TIMEOUT_MS, `check end ${B.PM_ADD_CHECK_MS} + inbox ${B.INBOX_MS} + margin ${B.SAFETY_MARGIN_MS} > ${B.HOOK_TIMEOUT_MS}`);
  assert.ok(B.CHECK_MIN_MS >= 2 * GH_TYPICAL_MS + 2 * SPAWN_SLACK_MS, "the check stage holds two gh calls");
  for (const k of ["WRITE_MUTATION_MS", "WRITE_REREAD_MS", "ENSURE_CARD_MIN_MS", "ENSURE_REREAD_MS"]) assert.strictEqual(B[k], undefined, `budget.js still exports the retired ${k}`);
});
test("H3 the origin limit has one source: title.js and writer-common.js hold no copy", () => {
  const { ORIGIN_TIMEOUT_MS } = P.load("bin/lib/forge-kind.js");
  assert.strictEqual(ORIGIN_TIMEOUT_MS, 1000);
  const T = P.load("hooks/user-prompt-submit-issue-title/title.js");
  if (T.ORIGIN_TIMEOUT_MS !== undefined) assert.strictEqual(T.ORIGIN_TIMEOUT_MS, ORIGIN_TIMEOUT_MS);
  const C = P.load("hooks/pm-session/writer-common.js");
  for (const k of ["WRITER_CHECK_BUDGET_MS", "WRITER_WRITE_BUDGET_MS", "ORIGIN_TIMEOUT_MS"]) assert.strictEqual(C[k], undefined, `writer-common.js still exports ${k}`);
});
caseEnd();

caseBegin("hook-budget-windows", "hooks/pm-session/budget.js");
test("W1 createHookBudget derives every stage deadline from startedAt and now", () => {
  const B = S.budgetMod();
  let t = 1000;
  const b = B.createHookBudget({ startedAt: 1000, now: () => t });
  const hd = 1000 + B.HOOK_TIMEOUT_MS - B.SAFETY_MARGIN_MS;
  assert.strictEqual(b.hookDeadlineAt, hd);
  assert.strictEqual(b.checkDeadline(), Math.min(1000 + B.PM_ADD_CHECK_MS, hd - B.INBOX_MS));
  assert.ok(b.checkDeadline() <= hd - B.INBOX_MS, "the check never eats the inbox");
  t = 5000;
  assert.strictEqual(b.checkDeadline(), Math.min(1000 + B.PM_ADD_CHECK_MS, hd - B.INBOX_MS), "the check deadline counts from startedAt, not now");
  assert.strictEqual(b.checkDeadline({ write: false }), hd - B.INBOX_MS, "resume-session runs its check to the inbox stage");
  t = 1000;
  assert.strictEqual(b.inboxMs(), B.INBOX_MS);
  t = hd - 500;
  assert.strictEqual(b.inboxMs(), 500);
  assert.strictEqual(b.left(), 500);
  t = hd + 10;
  assert.strictEqual(b.left(), 0, "left() never goes negative");
  assert.strictEqual(b.inboxMs(), 0, "inboxMs() is 0 past the hook deadline");
});
test("W2 createUnlimitedBudget has no limit; budgetOf falls back to it when deps carry no budget", () => {
  const B = S.budgetMod();
  const u = B.createUnlimitedBudget();
  assert.strictEqual(u.limited, false);
  assert.strictEqual(u.hookDeadlineAt, Infinity);
  assert.strictEqual(u.checkDeadline(), Infinity);
  assert.strictEqual(u.checkDeadline({ write: false }), Infinity);
  assert.strictEqual(u.inboxMs(), B.INBOX_MS);
  assert.strictEqual(u.left(), Infinity);
  for (const deps of [undefined, null, {}]) assert.strictEqual(B.budgetOf(deps).limited, false, JSON.stringify(deps));
  const limited = B.createHookBudget({ startedAt: 0, now: () => 0 });
  assert.strictEqual(B.budgetOf({ budget: limited }), limited);
});
caseEnd();

caseBegin("hook-budget-title-skips-when-spent", "hooks/user-prompt-submit-issue-title/title.js");
test("T1 a spent budget skips the tracker fetch and counts no failure; a fresh one still fetches", () => {
  const B = S.budgetMod();
  const T = P.load("hooks/user-prompt-submit-issue-title/title.js");
  const fetch = (late) => {
    const W = createWorld({ G, delay: S.slow(0) });
    return W.run(() => {
      const budget = B.createHookBudget({ startedAt: W.now() - late, now: () => W.now() });
      const rec = { titles: {}, failures: {} };
      const title = T.titleFor({ number: 31529, repo: "o/r" }, rec, { spawnSync: W.spawnSync, budget, now: () => Date.now() }, S.cwd, Date.now());
      return { title, rec, gh: W.calls.filter((c) => c.kind !== "git").length };
    });
  };
  const fresh = fetch(0);
  assert.ok(fresh.gh >= 1, `a fresh budget fetches the title: ${JSON.stringify(fresh)}`);
  const spent = fetch(B.HOOK_TIMEOUT_MS);
  assert.strictEqual(spent.title, null);
  assert.strictEqual(spent.gh, 0, `no gh call on a spent budget: ${JSON.stringify(spent)}`);
  assert.deepStrictEqual(spent.rec.failures, {}, "a skipped fetch is retried at the next prompt");
});
caseEnd();

caseBegin("hook-budget-e2e-pm-add", "hooks/pm-session/writer.js");
for (const ms of [400, 900]) {
  test(`E1 /pm-add #2105 #3151 beside another active PM, every forge call ${ms} ms: accepted within the hook`, () => {
    const other = S.seed({ issues: [31501], base: "PM-oth" });
    const me = S.seed({ issues: [31502] });
    try {
      const x = S.respond(me.sid, P.wrapped("pm-add", "#2105 #3151"), { delay: S.slow(ms) });
      S.assertAccepted(x, "add", me.tag);
      S.assertWithinHook(x);
      checksInWindow(x, 1);
      assert.deepStrictEqual(S.mutations(x), [], `no forge write: the PM state is the only record (#3205): ${S.brief(x)}`);
      assert.ok(x.calls.every((c) => c.outcome !== "ETIMEDOUT"), S.brief(x));
      assert.deepStrictEqual(S.nums(me.sid).sort((a, b) => a - b), [2105, 3151, 31502], S.brief(x));
    } finally {
      S.archive(other.sid);
      S.archive(me.sid);
    }
  });
}
caseEnd();

// A small allowance for the real run time of the hook code between two virtual-clock reads.
const CLOCK_SLACK_MS = 150;

// common(x) — what every accepted run under the budget must show.
function common(x) {
  S.assertWithinHook(x);
  assert.ok(x.calls.every((c) => c.outcome !== "ETIMEDOUT"), `a forge call was killed: ${S.brief(x)}`);
}
function cleanup(sids) {
  for (const sid of sids) S.archive(sid);
  G.setMap({});
}
// checks(x) -> the overlap check's forge reads (every GraphQL read but the inbox's).
const checks = (x) => S.reads(x).filter((c) => !String(c.query || "").includes(S.INBOX_QUERY));
// checksInWindow(x, min) — at least min check reads, each killed no later than checkDeadline(), all before the inbox.
function checksInWindow(x, min) {
  const cs = checks(x);
  assert.ok(cs.length >= min, `expected ${min}+ overlap check reads: ${S.brief(x)}`);
  const end = x.B.createHookBudget({ startedAt: x.V0, now: () => x.V0 }).checkDeadline();
  for (const c of cs) assert.ok(c.start + c.timeout <= end + CLOCK_SLACK_MS, `a check read runs past checkDeadline(): ${S.brief(x)}`);
  const firstInbox = x.calls.findIndex((c) => c.kind === "graphql" && String(c.query || "").includes(S.INBOX_QUERY));
  if (firstInbox >= 0) assert.ok(cs.every((c) => x.calls.indexOf(c) < firstInbox), `a check read after the inbox: ${S.brief(x)}`);
}

caseBegin("hook-budget-e2e-other-commands", "hooks/pm-session/writer.js");
for (const ms of [400, 900]) {
  test(`C1 /pm-init with another active PM, forge calls ${ms} ms: accepted, the PM state written, within the hook`, () => {
    const other = S.seed({ issues: [31530], base: "PM-oth" });
    const sid = S.nextSid();
    const tag = S.nextTag("PM-init");
    P.seedState(sid);
    try {
      const x = S.respond(sid, P.wrapped("pm-init", `${tag} #31531 budget theme`), { delay: S.slow(ms) });
      S.assertAccepted(x, "init", tag);
      common(x);
      checksInWindow(x, 1);
      assert.deepStrictEqual(S.mutations(x), [], S.brief(x));
      const pm = P.readPm(sid);
      assert.match(String(pm.id), /^pm-[a-z2-7]{10}$/, JSON.stringify(pm));
      assert.strictEqual(pm.name, tag);
      assert.deepStrictEqual(S.nums(sid), [31531]);
    } finally { cleanup([other.sid, sid]); }
  });
  test(`C2 /pm-remove, forge calls ${ms} ms: accepted with no forge check, the PM state updated, within the hook`, () => {
    const me = S.seed({ issues: [31541, 31542] });
    try {
      const x = S.respond(me.sid, P.wrapped("pm-remove", "#31542 done elsewhere"), { delay: S.slow(ms) });
      S.assertAccepted(x, "remove", me.tag);
      common(x);
      assert.deepStrictEqual(checks(x), [], `a removal reads nothing from the forge: ${S.brief(x)}`);
      assert.deepStrictEqual(S.mutations(x), [], S.brief(x));
      assert.deepStrictEqual(S.nums(me.sid), [31541]);
    } finally { cleanup([me.sid]); }
  });
  test(`C3 /pm-rename, forge calls ${ms} ms: accepted with no forge call, only the name changes, within the hook`, () => {
    const me = S.seed({ issues: [31551, 31552] });
    const to = S.nextTag("PM-ren");
    try {
      const x = S.respond(me.sid, P.wrapped("pm-rename", to), { delay: S.slow(ms) });
      S.assertAccepted(x, "rename", to);
      common(x);
      assert.deepStrictEqual(x.calls.filter((c) => c.kind === "graphql"), [], `a rename reads and writes nothing on the forge: ${S.brief(x)}`);
      const pm = P.readPm(me.sid);
      assert.strictEqual(pm.name, to);
      assert.strictEqual(pm.id, me.id, "a rename changed the PM id");
      assert.deepStrictEqual(S.nums(me.sid), [31551, 31552]);
    } finally { cleanup([me.sid]); }
  });
  test(`C4 /resume-session --from, forge calls ${ms} ms: inherited with no field write, within the hook`, () => {
    const up = S.seed({ issues: [31561] });
    const down = S.nextSid();
    P.seedState(down);
    try {
      const x = S.respond(down, P.wrapped("resume-session", `--from ${up.sid}`), { delay: S.slow(ms) });
      S.assertAccepted(x, "inherit", up.tag);
      common(x);
      assert.deepStrictEqual(S.mutations(x), [], S.brief(x));
    } finally { cleanup([up.sid, down]); }
  });
}
caseEnd();

caseBegin("hook-budget-refusal-wording", "hooks/pm-session/writer.js");
const refusal = (o) => {
  const me = S.seed({ issues: [31571] });
  try {
    return S.respond(me.sid, P.wrapped("pm-add", "#31572"), o);
  } finally { cleanup([me.sid]); }
};
const killFirstRead = (c) => (c.kind === "graphql" && c.kindIndex === 0 ? 999999 : 0);
const noSpawn = (c) => (c.kind === "graphql" ? "ENOENT" : null);
test("F1 a hook that starts with its check stage already spent refuses with budget-exhausted and calls no gh", () => {
  const x = refusal({ lateMs: 8000 });
  S.assertRefusedWith(x, "budget-exhausted");
  assert.strictEqual(x.calls.filter((c) => c.kind === "graphql").length, 0, S.brief(x));
  assert.deepStrictEqual(S.ghStrays(x), [], S.brief(x));
});
test("F2 a gh call killed at its timeout refuses with the timeout wording", () => {
  const x = refusal({ delay: killFirstRead });
  S.assertRefusedWith(x, "timeout");
  assert.ok(x.calls.some((c) => c.outcome === "ETIMEDOUT"), S.brief(x));
  S.assertWithinHook(x);
});
test("F3 a gh that cannot be spawned (ENOENT) refuses with the spawn-failed wording", () => {
  const x = refusal({ fail: noSpawn });
  S.assertRefusedWith(x, "spawn-failed");
  S.assertWithinHook(x);
});
// /pm-remove and /pm-rename read no owner from the forge any more (#3205): a killed or unspawnable gh refuses neither.
for (const [label, cmd, args, o] of [
  ["/pm-remove while every gh read is killed", "pm-remove", "#31602 done", { delay: (c) => (c.kind === "graphql" ? 999999 : 0) }],
  ["/pm-rename while gh cannot be spawned", "pm-rename", null, { fail: noSpawn }],
]) {
  test(`F4 ${label} is accepted from the PM state alone, within the hook`, () => {
    const me = S.seed({ issues: [31601, 31602] });
    const to = S.nextTag("PM-ren");
    try {
      const x = S.respond(me.sid, P.wrapped(cmd, args || to), o);
      S.assertAccepted(x, cmd.slice(3), args ? me.tag : to);
      assert.deepStrictEqual(checks(x), [], S.brief(x));
      assert.deepStrictEqual(S.mutations(x), [], S.brief(x));
      assert.deepStrictEqual(S.nums(me.sid), args ? [31601] : [31601, 31602]);
      S.assertWithinHook(x);
    } finally { cleanup([me.sid]); }
  });
}
caseEnd();

caseBegin("hook-budget-lock-wait", "hooks/pm-session/writer.js");
test("L1 a held PM lock is waited for only as long as the budget has left, not the full PM_LOCK_WAIT_MS", () => {
  const B = S.budgetMod();
  const L = P.load("hooks/pm-session/pm-lock.js");
  const LEFT_MS = 300;
  // A live holder (this process) with no start_ms: never judged gone, so no start-time spawn; fresh, so not stale.
  const file = L.lockPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, token: "held-by-test", host: os.hostname(), at: new Date().toISOString() }));
  const me = S.seed({ issues: [31621] });
  try {
    const lateMs = B.HOOK_TIMEOUT_MS - B.SAFETY_MARGIN_MS - LEFT_MS;
    const x = S.respond(me.sid, P.wrapped("pm-add", "#31622"), { lateMs, delay: S.slow(0) });
    assert.ok(typeof x.r.block === "string" && /pm-lock-busy/.test(x.r.block), `expected a pm-lock-busy refusal: ${S.brief(x)}`);
    const ran = x.end - x.V0 - lateMs;
    assert.ok(ran < L.PM_LOCK_WAIT_MS - 500, `waited ${Math.round(ran)} ms with ${LEFT_MS} ms left (PM_LOCK_WAIT_MS ${L.PM_LOCK_WAIT_MS})`);
    assert.deepStrictEqual(S.mutations(x), [], S.brief(x));
  } finally {
    fs.rmSync(file, { force: true });
    cleanup([me.sid]);
  }
});
caseEnd();

caseBegin("hook-budget-post-write-stages", "hooks/pm-session/writer.js");
require("./feat-pm-hook-budget/gap-cases").postWrite(S, cleanup, CLOCK_SLACK_MS);
caseEnd();
caseBegin("hook-budget-production-origin", "hooks/pm-session/budget.js");
require("./feat-pm-hook-budget/gap-cases").origin(S);
caseEnd();
caseBegin("hook-budget-writer-default-budget", "hooks/pm-session/writer.js");
require("./feat-pm-hook-budget/gap-cases").writerDefault(S, cleanup);
caseEnd();

"use strict";
// Case bodies for #3168's batched owner lookup on the #3205 contract (entry: tests/bin/feature-3135-pm-owner-gate.js).
// The entry wraps them in caseBegin / caseEnd and calls registerOwner / registerCommon / registerInbox here. The fake
// gh and the PM states (PM-hold lists 9102 / 9104 / 9107 / 9110, PM-dup lists 9110) are the ones the entry prepares.

// owner.js side: resolveOwnersBatch reads the ancestor chains of the refs no PM lists directly, in one call, and
// returns a whole failure as {ok:false, reason}.
function registerOwner(t) {
  const { test, assert, P, ref, brief, report, scan, owner, HOLD_ID } = t;
  const { refKey } = require(P.ROOT + "/bin/lib/forge-issue-links");
  // fakeFetch(answer) -> a fetchAncestorChains that counts its calls; answer(refs) builds the return value.
  function fakeFetch(answer) {
    const calls = [];
    const fetch = (refs, o) => { calls.push({ refs: refs.map((r) => r.number), o }); return answer(refs); };
    return { fetch, calls };
  }
  // 9201's chain reaches 9104 (PM-hold), 9202's reaches nothing held, 9203's parent is 9107 (PM-hold).
  const CHAINS = { 9201: [9206, 9104], 9202: [9206], 9203: [9107] };
  const chainsOk = (rs) => ({ ok: true, results: Object.fromEntries(rs.map((r) => [refKey(r.repo, r.number), { ok: true, chain: (CHAINS[r.number] || []).map((number) => ({ repo: "o/r", number })) }])) });
  const ctx = (fetch) => ({ scan, report: report(), forgeKind: "github", timeoutMs: 4000, fetchAncestorChains: fetch });

  test("B1 resolveOwnersBatch reads only the unlisted refs' chains, in one call, and answers every ref in input order", () => {
    const refs = [ref(9201), ref(9107), ref(9202), ref(9203)];
    const f = fakeFetch(chainsOk);
    const mod = owner();
    assert.strictEqual(typeof mod.resolveOwnersBatch, "function", "resolveOwnersBatch is not exported");
    const r = mod.resolveOwnersBatch(refs, ctx(f.fetch));
    assert.strictEqual(f.calls.length, 1, `fetchAncestorChains calls: ${brief(f.calls)}`);
    assert.deepStrictEqual(f.calls[0].refs, [9201, 9202, 9203], "a directly listed ref was walked");
    assert.ok(Number.isFinite(f.calls[0].o.deadlineAt), brief(f.calls[0].o));
    assert.strictEqual(r.ok, true, brief(r));
    assert.deepStrictEqual(r.answers.map((a) => [a.ok, a.owner && a.owner.id]), [[true, HOLD_ID], [true, HOLD_ID], [true, null], [true, HOLD_ID]], brief(r));
  });
  test("B1b every ref listed directly: no chain is read", () => {
    const f = fakeFetch(chainsOk);
    const r = owner().resolveOwnersBatch([ref(9102), ref(9107)], ctx(f.fetch));
    assert.strictEqual(f.calls.length, 0, brief(f.calls));
    assert.deepStrictEqual(r.answers.map((a) => a.owner && a.owner.id), [HOLD_ID, HOLD_ID], brief(r));
  });
  test("B2 resolveOwnersBatch's whole failure is {ok:false, reason} (not expanded into per-ref answers)", () => {
    for (const reason of ["timeout", "budget-exhausted", "spawn-failed", "gh_exec_failed"]) {
      const f = fakeFetch(() => ({ ok: false, reason }));
      const r = owner().resolveOwnersBatch([ref(9201), ref(9202)], ctx(f.fetch));
      assert.strictEqual(f.calls.length, 1);
      assert.deepStrictEqual(r, { ok: false, reason }, `${reason}: ${brief(r)}`);
    }
  });
  test("B3 resolveOwners stays the flattening of batched: same reason for every ref on whole failure, answer array on success", () => {
    const fail = fakeFetch(() => ({ ok: false, reason: "timeout" }));
    const r = owner().resolveOwners([ref(9201), ref(9202)], ctx(fail.fetch));
    assert.deepStrictEqual(r, [{ ok: false, reason: "timeout" }, { ok: false, reason: "timeout" }]);
    const r2 = owner().resolveOwners([ref(9201)], ctx(fakeFetch(chainsOk).fetch));
    assert.ok(Array.isArray(r2) && r2.length === 1 && r2[0].ok && r2[0].owner.id === HOLD_ID, brief(r2));
  });
}

// swapOwnersOf(common, fn, body) -> {out, calls, timeouts}: sets common.ownersOf to fn only during body(), recording each call's
// ref numbers and timeoutMs. decidedOwnersOf / decidedOwnerOf go through module.exports.ownersOf, so swapping the export reaches them.
function swapOwnersOf(common, fn, body) {
  const saved = common.ownersOf;
  const calls = [];
  const timeouts = [];
  common.ownersOf = (refs, timeoutMs, ...rest) => {
    calls.push((refs || []).map((r) => r.number));
    timeouts.push(timeoutMs);
    return fn(refs, timeoutMs, ...rest);
  };
  try { return { out: body(), calls, timeouts }; } finally { common.ownersOf = saved; }
}

// common.js side: ownersOf / decidedOwnersOf and the single-ref versions (ownerOf / decidedOwnerOf) share the same judgment.
function registerCommon(t) {
  const { test, assert, P, ref, brief, report, scan, HOLD_ID, SEVERAL } = t;
  const C = () => P.load("bin/lib/pm-notify/common.js");
  test("T12 decidedOwnerOf(ref) equals decidedOwnersOf([ref]).answers[0] (nobody / ancestor / direct / several)", () => {
    const c = C();
    assert.strictEqual(typeof c.decidedOwnersOf, "function", "decidedOwnersOf is not exported");
    const nums = [9103, 9105, 9107, SEVERAL];
    for (const num of nums) {
      const one = c.decidedOwnerOf(ref(num), 60000, report());
      const many = c.decidedOwnersOf([ref(num)], 60000, report());
      assert.strictEqual(many.ok, true, `${num}: ${brief(many)}`);
      assert.deepStrictEqual(one, many.answers[0], `${num}: one=${brief(one)} many=${brief(many)}`);
    }
    const many = c.decidedOwnersOf(nums.map(ref), 60000, report());
    assert.strictEqual(many.ok, true, brief(many));
    assert.deepStrictEqual(many.answers[0], { ok: true, owner: null }, brief(many));
    assert.deepStrictEqual([many.answers[1].ok, many.answers[1].owner && many.answers[1].owner.id], [true, HOLD_ID], brief(many));
    assert.deepStrictEqual([many.answers[2].ok, many.answers[2].owner && many.answers[2].owner.id], [true, HOLD_ID], brief(many));
    assert.strictEqual(many.answers[3].ok, false, brief(many));
    assert.match(String(many.answers[3].reason), /^several-holders: .*pm-holdaaaaa/, brief(many));
    assert.deepStrictEqual(many.answers[3].several.map((o) => o.name).sort(), ["PM-dup", "PM-hold"], brief(many));
  });
  test("B4 a throw inside ownersOf returns {ok:false, reason:\"owner-error\"} (the throw does not escape)", () => {
    const c = C();
    assert.strictEqual(typeof c.ownersOf, "function", "ownersOf is not exported");
    const saved = scan.listActivePms;
    scan.listActivePms = () => { throw new TypeError("broken PM state"); };
    let r;
    try { assert.doesNotThrow(() => { r = c.ownersOf([ref(9107)], 60000, report()); }); } finally { scan.listActivePms = saved; }
    assert.deepStrictEqual(r, { ok: false, reason: "owner-error" }, brief(r));
  });
  test("B5 single-ref ownerOf returns a whole failure as {ok:false, reason}, with the same reason as ownersOf's whole failure", () => {
    const c = C();
    // A gh that cannot start: the ancestor walk of 9105 becomes a whole failure.
    const dead = () => ({ error: Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" }), status: null, stdout: "", stderr: "" });
    const batch = c.ownersOf([ref(9105)], 60000, report(), { spawnSync: dead });
    assert.strictEqual(batch.ok, false, brief(batch));
    assert.ok(!Array.isArray(batch.answers), `a whole failure must not carry answers: ${brief(batch)}`);
    const one = c.ownerOf(ref(9105), 60000, report(), { spawnSync: dead });
    assert.deepStrictEqual(one, { ok: false, reason: batch.reason }, `one=${brief(one)} batch=${brief(batch)}`);
  });
  test("B8 single-ref decidedOwnerOf returns ownersOf's whole failure as-is as {ok:false, reason} (ownersOf called once)", () => {
    const c = C();
    assert.strictEqual(typeof c.ownersOf, "function", "ownersOf is not exported");
    for (const reason of ["timeout", "budget-exhausted", "parse_failed"]) {
      const { out, calls } = swapOwnersOf(c, () => ({ ok: false, reason }), () => c.decidedOwnerOf(ref(9107), 60000, report()));
      assert.strictEqual(calls.length, 1, `${reason}: ownersOf calls ${brief(calls)}`);
      assert.deepStrictEqual(out, { ok: false, reason }, `${reason}: ${brief(out)}`);
    }
  });
}

// inbox side: takeUnassigned looks up all unassigned refs in one ownersOf call and discards nothing on a whole failure.
// ownersOf is swapped through common's exports (decidedOwnersOf goes through module.exports.ownersOf).
function registerInbox(t) {
  const { test, assert, P, brief, X, INBOX, sid, ORIGIN } = t;
  const COMMON = P.load("bin/lib/pm-notify/common.js");
  const at = (num) => `o/r#${num}`;
  const entry = (num) => ({ id: `b-${num}`, point: "start", issue: at(num), from_session: sid(), at: "2026-11-01T00:00:00.000Z" });
  const withOwnersOf = (fn, body) => swapOwnersOf(COMMON, fn, body);
  test("B6 inbox: the unassigned lookup carries every ref in one ownersOf call, capped by runInbox's remaining budget (not cut at 2000)", () => {
    const me = sid();
    P.seedPm(me, P.pm({ id: "pm-batchaaaa", name: "PM-batch-inbox", issues: [] }));
    X.writeBox("unassigned", [9105, 9103].map(entry));
    const real = COMMON.ownersOf;
    assert.strictEqual(typeof real, "function", "ownersOf is not exported");
    const budgetMs = 60000;
    const { out, calls, timeouts } = withOwnersOf((...a) => real(...a), () => INBOX().runInbox(me, { origin: ORIGIN, budgetMs }));
    assert.strictEqual(calls.length, 1, `ownersOf calls: ${brief(calls)} / ${out}`);
    assert.deepStrictEqual([...calls[0]].sort(), [9103, 9105], brief(calls));
    const ms = Number(timeouts[0]);
    assert.ok(ms > 2000 && ms <= budgetMs, `ownersOf timeoutMs ${timeouts[0]} is not the inbox budget left (<= ${budgetMs})`);
    const left = X.readBox("unassigned").map((e) => e.id);
    assert.ok(left.includes("b-9105") && !left.includes("b-9103"), `9105 (another PM) stays, 9103 (no owner) goes: ${left}`);
  });
  test("B7 inbox: on ownersOf's whole failure (timeout) no unassigned entry is discarded and the still-holds line is printed", () => {
    const me = sid();
    P.seedPm(me, P.pm({ id: "pm-batchbbbb", name: "PM-batch-fail", issues: [] }));
    X.writeBox("unassigned", [9105, 9103].map(entry));
    const { out, calls } = withOwnersOf(() => ({ ok: false, reason: "timeout" }), () => INBOX().runInbox(me, { origin: ORIGIN, budgetMs: 60000 }));
    assert.strictEqual(calls.length, 1, `ownersOf calls: ${brief(calls)} / ${out}`);
    const left = X.readBox("unassigned").map((e) => e.id).sort();
    assert.deepStrictEqual(left, ["b-9103", "b-9105"], `a whole failure discarded a notification: ${left}`);
    assert.match(String(out), /unassigned\.jsonl still holds 2 notification/, String(out));
  });
}

module.exports = { registerOwner, registerCommon, registerInbox };

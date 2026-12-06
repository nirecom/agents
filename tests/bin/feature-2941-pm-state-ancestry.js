"use strict";
// tests/bin/feature-2941-pm-state-ancestry.js
// Tests: bin/lib/pm-state/ancestry.js, bin/lib/pm-state/overlap.js
// Tags: TL1, scope:issue-specific, pm-session, forge, gh, issue-3180, issue-3205
// #2941 the range rule (holdersOf: direct + every held meta ancestor), its failure classes and
// retryability, prefetch batching / memo / deadline, and findOverlapBoth's relations and priority (#3180).
// The real fetchAncestorChains runs against a fake gh (tests/bin/feature-2941-pm-state-cli/fake-gh.js).
// TL3 gap: real GitHub sub-issue chains and label pages are not queried; the fake answers their shape.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const P = require("../lib/pm-state-fixture");
const { ghEnv } = require("./feature-2941-pm-state-cli/gh-env");

const restore = isolate();
const G = ghEnv("pm-ancestry-");
after(() => { G.restore(); restore(); });

const R = (n) => ({ number: n, repo: "o/r" });
// H(name, nums) -> a holder {id, name, session_id, issues} (#3205: a PM is identified by its PM id).
const H = (name, nums) => ({ id: `pm-${`${name.slice(3).toLowerCase()}zzzzzzzzzz`.slice(0, 10)}`, name, session_id: P.uuid(0x2941a000 + nums[0]), issues: nums.map(R) });
const meta = (parent) => ({ parent: parent ? R(parent) : null, labels: ["bug", "meta"] });
const plain = (parent) => ({ parent: parent ? R(parent) : null, labels: ["bug"] });
// World: 100 meta > 110 meta > 111 > 112; 200 plain > 201; 300 plain(held) > 302; 400 label page
// overflow > 401; 500 > 501 > … > 511 (11 ancestors); 600 meta > … > 608 (depth 8); 700 missing;
// 800 <-> 801 cycle. Overlap: 1000 meta A > 1010 meta B > 1011 C, 1012 D; 1100 plain S > 1101.
const MAP = {
  "o/r#100": meta(), "o/r#110": meta(100), "o/r#111": plain(110), "o/r#112": plain(111),
  "o/r#200": plain(), "o/r#201": plain(200), "o/r#300": plain(), "o/r#302": plain(300),
  "o/r#400": { parent: null, labels: ["x"], more: true }, "o/r#401": plain(400),
  "o/r#600": meta(), "o/r#700": { missing: true }, "o/r#800": plain(801), "o/r#801": plain(800),
  "o/r#1000": meta(), "o/r#1010": meta(1000), "o/r#1011": plain(1010), "o/r#1012": plain(1010),
  "o/r#1100": plain(), "o/r#1101": plain(1100),
};
for (let i = 501; i <= 511; i++) MAP[`o/r#${i}`] = plain(i - 1);
MAP["o/r#500"] = plain();
for (let i = 601; i <= 608; i++) MAP[`o/r#${i}`] = plain(i - 1);
G.setMap(MAP);

const A = () => P.load("bin/lib/pm-state/ancestry.js");
const O = () => P.load("bin/lib/pm-state/overlap.js");
const L = () => P.load("bin/lib/forge-issue-links.js");

// mk(opts) -> a fresh ancestry over the real fetchAncestorChains; asserts the new contract's shape.
function mk(o = {}) {
  const links = L();
  assert.strictEqual(typeof links.fetchAncestorChains, "function", "forge-issue-links.fetchAncestorChains is missing");
  const a = A().createAncestry(Object.assign({ fetchAncestorChains: links.fetchAncestorChains, now: () => Date.now() }, o));
  assert.strictEqual(typeof a.prefetch, "function", "createAncestry(...).prefetch is missing");
  assert.strictEqual(typeof a.holdersOf, "function", "createAncestry(...).holdersOf is missing");
  return a;
}
function holders(ref, hs, o) {
  const a = mk(o);
  a.prefetch([ref].concat(...hs.map((h) => h.issues)));
  return a.holdersOf(ref, hs);
}
const viaNums = (r) => (r.viaMeta || []).map((v) => v.ancestor.number).sort((x, y) => x - y);
const fails = (r, reason, retryable) => {
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.reason, reason, JSON.stringify(r));
  assert.strictEqual(r.retryable, retryable, JSON.stringify(r));
};

caseBegin("ancestry-holders-of-range-rule", "bin/lib/pm-state/ancestry.js");
test("children and grandchildren of a held meta are in its range", () => {
  const h = H("PM-am", [110]);
  for (const n of [111, 112]) {
    const r = holders(R(n), [h]);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(viaNums(r), [110], `#${n}`);
    assert.strictEqual(r.viaMeta[0].holder.name, "PM-am");
  }
});
test("a child of a held plain issue is out of range unless a held meta is above", () => {
  const r = holders(R(201), [H("PM-ap", [200])]);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.direct, []);
  assert.deepStrictEqual(r.viaMeta, []);
});
test("a held ancestor without the meta label is no hit", () => {
  const r = holders(R(302), [H("PM-an", [300])]);
  assert.deepStrictEqual([r.ok, r.viaMeta], [true, []], JSON.stringify(r));
});
test("viaMeta returns every held meta up to the root (no nearest-wins)", () => {
  const r = holders(R(111), [H("PM-a1", [100]), H("PM-a2", [110])]);
  assert.deepStrictEqual(viaNums(r), [100, 110], JSON.stringify(r));
});
test("direct lists the holder of the ref itself", () => {
  const r = holders(R(111), [H("PM-ad", [111])]);
  assert.deepStrictEqual(r.direct.map((h) => h.name), ["PM-ad"], JSON.stringify(r));
});
test("a chain of depth 8 resolves to its meta root", () => {
  assert.deepStrictEqual(viaNums(holders(R(608), [H("PM-a8", [600])])), [600]);
});
caseEnd();

caseBegin("ancestry-failure-classes", "bin/lib/pm-state/ancestry.js");
test("a held ancestor whose labels overflow the first page is label-overflow, not retryable", () => {
  fails(holders(R(401), [H("PM-ao", [400])]), "label-overflow", false);
});
test("label overflow on an ancestor nobody holds does not matter", () => {
  const r = holders(R(401), [H("PM-ax", [100])]);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});
test("a parent at the cap level is depth-cap; a missing alias is issue_not_found; a loop is cycle", () => {
  const h = H("PM-af", [100]);
  fails(holders(R(511), [h]), "depth-cap", false);
  fails(holders(R(700), [h]), "issue_not_found", false);
  fails(holders(R(800), [h]), "cycle", false);
});
test("a ref without a repo is repo-unknown, not retryable", () => {
  const a = mk();
  a.prefetch([R(100)]);
  fails(a.holdersOf({ number: 100 }, [H("PM-ar", [100])]), "repo-unknown", false);
});
// #2942: a parse failure does not heal on retry (the same forge answer parses the same way).
// #3152: a deadline already passed is budget-exhausted (gh never ran), still retryable.
test("gh_exec_failed and budget-exhausted are retryable; parse_failed is not", () => {
  const h = H("PM-ag", [100]);
  try {
    G.mode("fail");
    fails(holders(R(111), [h]), "gh_exec_failed", true);
    G.mode("garbage");
    fails(holders(R(111), [h]), "parse_failed", false);
  } finally { G.mode(null); }
  fails(holders(R(111), [h], { deadlineAt: Date.now() - 1 }), "budget-exhausted", true);
});
test("a timeout stored before #3152 still reads as retryable", () => {
  const a = A().createAncestry({ fetchAncestorChains: () => ({ ok: false, reason: "timeout" }), now: () => Date.now() });
  a.prefetch([R(111)]);
  fails(a.holdersOf(R(111), [H("PM-at", [110])]), "timeout", true);
});
test("MAX_ANCESTOR_DEPTH stays 10", () => {
  assert.strictEqual(A().MAX_ANCESTOR_DEPTH, 10);
});
caseEnd();

caseBegin("ancestry-prefetch-batch-memo-deadline", "bin/lib/pm-state/ancestry.js");
test("up to 50 refs are one query; a second prefetch of the same refs asks nothing", () => {
  const a = mk();
  const refs = Array.from({ length: 50 }, (_, i) => R(2000 + i));
  const before = G.calls();
  a.prefetch(refs);
  assert.strictEqual(G.calls() - before, 1);
  a.prefetch(refs.slice(0, 10));
  assert.strictEqual(G.calls() - before, 1, "memoised refs were asked again");
});
test("a deadline already passed asks nothing and every ref reads budget-exhausted", () => {
  const a = mk({ deadlineAt: Date.now() - 1 });
  const before = G.calls();
  a.prefetch([R(111), R(201)]);
  assert.strictEqual(G.calls() - before, 0);
  fails(a.holdersOf(R(111), [H("PM-dl", [110])]), "budget-exhausted", true);
});
caseEnd();

// heldOf(holders) -> the writer's held list [{issue, id, name, own, session_id}] of the other PMs' issues.
const heldOf = (hs) => hs.flatMap((h) => h.issues.map((issue) => ({ issue, id: h.id, name: h.name, own: false, session_id: h.session_id })));
// overlap(adds, others, o) -> findOverlapBoth over a fresh ancestry, prefetched the way hooks/pm-session/writer.js
// does (adds + held issues in one batch); counts the gh calls it made.
function overlap(adds, others, o) {
  const f = O().findOverlapBoth;
  assert.strictEqual(typeof f, "function", "overlap.findOverlapBoth is missing");
  const held = heldOf(others);
  const before = G.calls();
  const a = mk(o);
  a.prefetch(adds.map(R).concat(held.map((h) => h.issue)));
  const r = f(adds.map(R), held, a.chainOf);
  return { r, calls: G.calls() - before };
}
const isOverlap = (r, name, otherN, relation) => {
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.kind, "overlap", JSON.stringify(r));
  assert.strictEqual(r.relation, relation, JSON.stringify(r));
  assert.strictEqual(r.holder && r.holder.name, name, JSON.stringify(r));
  assert.strictEqual(r.other && r.other.number, otherN, JSON.stringify(r));
};

caseBegin("overlap-directions-and-priority", "bin/lib/pm-state/overlap.js");
test("under A's PM, adding meta B, C or D overlaps upward via A", () => {
  const pmA = H("PM-oA", [1000]);
  for (const n of [1010, 1011, 1012]) isOverlap(overlap([n], [pmA]).r, "PM-oA", 1000, "up");
});
test("under B's PM, adding meta A overlaps downward, a direction other than upward", () => {
  const down = overlap([1000], [H("PM-oB", [1010])]).r;
  isOverlap(down, "PM-oB", 1010, "down");
  const up = overlap([1011], [H("PM-oA", [1000])]).r;
  assert.notStrictEqual(down.relation, up.relation, JSON.stringify([down, up]));
});
test("two adds where one is an ancestor of the other overlap among themselves, with no holder", () => {
  const r = overlap([1011, 1000], []).r;
  assert.deepStrictEqual([r.ok, r.kind, r.relation, r.ref.number, r.other.number, r.holder], [false, "overlap", "among", 1011, 1000, undefined], JSON.stringify(r));
});
test("adds outside every held range pass", () => {
  assert.deepStrictEqual(overlap([201], [H("PM-oA", [1000])]).r, { ok: true });
});
// #3180: findOverlapBoth sees a non-meta ancestor; chains come from the real fetchAncestorChains over the fake gh.
test("a child of another PM's plain issue S overlaps upward via S (findOverlapBoth, #3180)", () => {
  const { findOverlapBoth } = O();
  assert.strictEqual(typeof findOverlapBoth, "function", "overlap.findOverlapBoth is missing");
  const res = L().fetchAncestorChains([R(1101), R(1100)], { timeoutMs: 30000 });
  const chainOf = (ref) => res.results[`${ref.repo}#${ref.number}`.toLowerCase()] || { ok: false, reason: "unread" };
  const heldS = [{ issue: R(1100), id: "pm-ssssssssss", name: "PM-oS", own: false }];
  const r = findOverlapBoth([R(1101)], heldS, chainOf);
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.ok(JSON.stringify(r).includes("PM-oS") && JSON.stringify(r).includes("1100"), JSON.stringify(r));
});
test("adds and the others' issues go to the forge in one query", () => {
  assert.strictEqual(overlap([1011, 1101, 111], [H("PM-o1", [1000]), H("PM-o2", [1100])]).calls, 1);
});
// #3205: the chain walk ignores labels, so a label overflow above an issue no longer blocks the check.
test("priority: overlap > unresolvable > unverified", () => {
  const pmA = H("PM-oA", [1000]);
  assert.strictEqual(overlap([700, 1011], [pmA]).r.kind, "overlap");
  const u = overlap([700], [pmA]).r;
  assert.deepStrictEqual([u.kind, u.reason, u.ref && u.ref.number], ["unresolvable", "issue_not_found", 700], JSON.stringify(u));
  assert.deepStrictEqual(overlap([401], [H("PM-oO", [400])]).r.relation, "up", "a held plain parent with label overflow is an upward overlap");
  try {
    G.mode("fail");
    const v = overlap([1011], [pmA]).r;
    assert.deepStrictEqual([v.kind, v.reason], ["unverified", "gh_exec_failed"], JSON.stringify(v));
  } finally { G.mode(null); }
  const stub = (ref) => (ref.number === 1 ? { ok: false, reason: "gh_exec_failed" } : ref.number === 2 ? { ok: false, reason: "cycle" } : { ok: true, chain: [] });
  const both = O().findOverlapBoth([R(1), R(2)], [], stub);
  assert.deepStrictEqual([both.kind, both.reason], ["unresolvable", "cycle"], JSON.stringify(both));
});
caseEnd();

// #3152: the unverified refusal's next action comes from forge-failure.js nextActionOf (one wording source).
caseBegin("overlap-unverified-next-action", "bin/lib/pm-state/overlap.js");
test("an overlap check whose deadline is spent words its refusal with nextActionOf(budget-exhausted)", () => {
  const F = P.load("bin/lib/forge-failure.js");
  assert.strictEqual(typeof F.nextActionOf, "function", "bin/lib/forge-failure.js does not export nextActionOf (#3152)");
  const r = overlap([1011], [H("PM-oN", [1000])], { deadlineAt: Date.now() - 1 }).r;
  assert.deepStrictEqual([r.kind, r.reason], ["unverified", "budget-exhausted"], JSON.stringify(r));
  const text = O().refusalText(r);
  assert.ok(text.includes(F.nextActionOf("budget-exhausted")), `refusal lacks nextActionOf(budget-exhausted): ${text}`);
});
caseEnd();

// #3026 decision 1: the user-facing refusal shows a home-repo ref as #N (refDisplay) and keeps another repo's
// ref in full; the `/pm-remove` argument stays full so it can be pasted. Assumed API: refusalText(r, home),
// unresolvableExit(reason, ancestor, home); the refLabelOf export is gone. The r objects are synthetic (no forge).
caseBegin("overlap-refusal-ref-display", "bin/lib/pm-state/overlap.js");
test("an upward overlap reads #1011 overlaps #1000 under home o/r, and the /pm-remove argument stays o/r#1000", () => {
  const r = { ok: false, kind: "overlap", ref: R(1011), other: R(1000), relation: "up", holder: { id: "pm-aaaaaaaaaa", name: "PM-oA", session_id: null, own: false } };
  const text = O().refusalText(r, "o/r");
  assert.ok(text.startsWith("#1011 overlaps #1000 (PM PM-oA)"), text);
  assert.ok(text.includes("`/pm-remove o/r#1000`"), text);
});
test("a ref of another repo stays in full form under home o/r", () => {
  const r = { ok: false, kind: "overlap", ref: R(1011), other: { number: 9, repo: "other/x" }, relation: "up", holder: { id: "pm-aaaaaaaaaa", name: "PM-oA", session_id: null, own: true } };
  const text = O().refusalText(r, "o/r");
  assert.ok(text.startsWith("#1011 overlaps other/x#9 (PM PM-oA)"), text);
});
test("an unresolvable label-overflow names #401 and ancestor #400 under home o/r", () => {
  const r = { ok: false, kind: "unresolvable", ref: R(401), reason: "label-overflow", ancestor: R(400) };
  const text = O().refusalText(r, "o/r");
  assert.ok(text.includes("cannot verify the scope of #401 "), text);
  assert.ok(text.includes("ancestor #400 ") && !text.includes("o/r#40"), text);
  assert.ok(O().unresolvableExit("label-overflow", R(400), "o/r").includes("ancestor #400 "), "unresolvableExit does not take home");
});
test("overlap.js no longer exports refLabelOf (display goes through refDisplay)", () => {
  const m = require(require("node:path").join(P.ROOT, "bin/lib/pm-state/overlap.js"));
  assert.strictEqual(m.refLabelOf, undefined, "refLabelOf is still exported");
});
caseEnd();

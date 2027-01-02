"use strict";
// tests/bin/feature-3342-issue-review-pm.js
// Tests: bin/lib/issue-review-pm.js, bin/lib/pm-destination.js
// Tags: TL1, bin, issue-create, issue-review, pm, pm-destination, table-driven, scope:issue-specific, pwsh-not-required
// #3342: which PM reviews a filing. Every lookup is injected through `deps`; the record files are
// the real ones under the isolated plans and state directories.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(restore);
const ROOT = path.resolve(__dirname, "..", "..");
const lib = () => require(path.join(ROOT, "bin", "lib", "issue-review-pm.js"));
const D = require(path.join(ROOT, "bin", "lib", "pm-destination.js"));

const REPO = "example/app";
const pm = (n) => ({ id: `pm-${n}`, name: `PM ${n}`, session_id: `sid-pm-${n}` });
const [A, B, C] = ["a", "b", "c"].map(pm);
const ref = (number, repo = REPO) => ({ repo, number });
const OWNER_REVIEW = "pm-destination";
const ISSUE_REVIEW = "issue-review-pm";
const looked = (...cands) => ({ decided: true, cands, undecided: [], reason: cands.length ? "" : "no-owner" });
const owners = (...answers) => ({ ok: true, answers });
const held = (owner) => ({ ok: true, owner });
const several = (...list) => ({ ok: false, reason: "several-holders: x", several: list });

let seq = 0;
const newSid = () => `f3342-pm-${++seq}`;
// depsOf(over) -> injected lookups that find nobody, and the list of those that ran.
function depsOf(over = {}) {
  const calls = [];
  const base = {
    roleOf: () => "workflow",
    pmCandidatesOf: () => looked(),
    ownRefsOf: () => [],
    closesIssuesOf: () => [],
    decidedOwnersOf: (refs) => owners(...refs.map(() => held(null))),
    pml2Of: () => ({ repo: REPO, pml2: null }),
  };
  const deps = {};
  for (const name of Object.keys(base)) {
    deps[name] = (...args) => { calls.push([name, ...args]); return (over[name] || base[name])(...args); };
  }
  return { deps, calls, ran: (name) => calls.filter((c) => c[0] === name) };
}
const find = (sid, over, opts = {}) => {
  const d = depsOf(over);
  return { d, r: lib().findReviewPm(sid, { repo: REPO, deps: d.deps, ...opts }) };
};
const brief = (r) => ({ dest: r.dest, rank: r.rank, pm: r.pm ? r.pm.id : null, record: r.record });
const ids = (r) => r.pms.map((p) => p.id).sort();
const mine = { ownRefsOf: () => [ref(30)], decidedOwnersOf: () => owners(held(B)) };
const pml2 = { pml2Of: () => ({ repo: REPO, pml2: C }) };

caseBegin("first-rank-with-a-pm-wins", "bin/lib/issue-review-pm.js");
test("first-rank-with-a-pm-wins: the search stops at the first rank that has someone", () => {
  const one = { pmCandidatesOf: () => looked(A) };
  const TABLE = [
    ["rank 1", { ...one, ...mine, ...pml2 }, { dest: "pm", rank: 1, pm: "pm-a", record: OWNER_REVIEW }, []],
    ["rank 2", { ...mine, ...pml2 }, { dest: "pm", rank: 2, pm: "pm-b", record: ISSUE_REVIEW }, ["decidedOwnersOf"]],
    ["rank 3", { ...pml2 }, { dest: "pm", rank: 3, pm: "pm-c", record: null }, ["pml2Of"]],
    ["nobody", {}, { dest: "none", rank: null, pm: null, record: null }, ["pml2Of"]],
  ];
  for (const [name, over, want, ran] of TABLE) {
    const { d, r } = find(newSid(), over);
    assert.deepStrictEqual(brief(r), want, name);
    for (const call of ran) assert.strictEqual(d.ran(call).length, 1, `${name}: ${call} ran`);
  }
  const { d } = find(newSid(), { pmCandidatesOf: () => looked(A) });
  assert.deepStrictEqual([d.ran("decidedOwnersOf"), d.ran("pml2Of")], [[], []], "no later rank is read after a hit");
});
test("rank 3 asks for the PML2 of the repo the issue goes to", () => {
  const { d } = find(newSid(), pml2, { repo: "example/other" });
  assert.deepStrictEqual(d.ran("pml2Of").map((c) => c[1]), ["example/other"]);
});
caseEnd();

caseBegin("issues-to-close-are-left-out-of-rank-2", "bin/lib/issue-review-pm.js");
test("issues-to-close-are-left-out-of-rank-2: an issue the session closes belongs to rank 1", () => {
  const over = { ownRefsOf: () => [ref(30), ref(31), ref(30, "example/other")], closesIssuesOf: () => [ref(30, "Example/App")], decidedOwnersOf: (refs) => owners(...refs.map(() => held(B))) };
  const { d, r } = find(newSid(), over);
  assert.deepStrictEqual(d.ran("decidedOwnersOf")[0][1], [ref(31), ref(30, "example/other")]);
  assert.deepStrictEqual(brief(r), { dest: "pm", rank: 2, pm: "pm-b", record: ISSUE_REVIEW });
  const all = find(newSid(), { ownRefsOf: () => [ref(30)], closesIssuesOf: () => [ref(30)], decidedOwnersOf: () => owners(held(B)), ...pml2 });
  assert.strictEqual(all.r.rank, 3, "nothing is left for rank 2");
});
caseEnd();

caseBegin("several-pms-of-a-rank-are-asked-once", "bin/lib/pm-destination.js");
test("several-pms-of-a-rank-are-asked-once: the answer goes to the record of that rank and is reused", () => {
  const RANKS = [
    ["rank 1", 1, OWNER_REVIEW, { pmCandidatesOf: () => looked(A, B) }],
    ["rank 2, one PM per issue", 2, ISSUE_REVIEW, { ownRefsOf: () => [ref(30), ref(31)], decidedOwnersOf: () => owners(held(A), held(B)) }],
    ["rank 2, several holders of one issue", 2, ISSUE_REVIEW, { ownRefsOf: () => [ref(30)], decidedOwnersOf: () => owners(several(A, B)) }],
  ];
  for (const [name, rank, record, over] of RANKS) {
    const sid = newSid();
    const first = find(sid, over).r;
    assert.deepStrictEqual(brief(first), { dest: "ask", rank, pm: null, record }, name);
    assert.deepStrictEqual(ids(first), ["pm-a", "pm-b"], name);
    const picked = find(sid, over, { pick: B.name }).r;
    assert.deepStrictEqual(brief(picked), { dest: "pm", rank, pm: "pm-b", record }, `${name}: the picked PM`);
    assert.deepStrictEqual(brief(find(sid, over).r), { dest: "pm", rank, pm: "pm-b", record }, `${name}: no second question`);
    const wider = rank === 1 ? { pmCandidatesOf: () => looked(A, B, C) } : { ownRefsOf: () => [ref(30)], decidedOwnersOf: () => owners(several(A, B, C)) };
    assert.strictEqual(find(sid, wider).r.dest, "ask", `${name}: another set of PMs is asked again`);
  }
});
test("one PM that owns several issues is one candidate", () => {
  const { r } = find(newSid(), { ownRefsOf: () => [ref(30), ref(31)], decidedOwnersOf: () => owners(held(B), held(B)) });
  assert.deepStrictEqual(brief(r), { dest: "pm", rank: 2, pm: "pm-b", record: ISSUE_REVIEW });
});
test("a pick outside the candidates is asked again and not recorded", () => {
  const sid = newSid();
  const over = { pmCandidatesOf: () => looked(A, B) };
  assert.strictEqual(find(sid, over, { pick: C.name }).r.dest, "ask");
  assert.strictEqual(D.readRecord(sid).state, "missing");
});
test("the choice of rank 2 never overwrites the record the PR contact shares", () => {
  const sid = newSid();
  assert.strictEqual(D.writeRecord(sid, { pm_id: A.id, candidate_ids: [A.id, C.id] }).ok, true, "premise: the PR contact's record");
  const before = fs.readFileSync(D.recordPath(sid), "utf8");
  const over = { ownRefsOf: () => [ref(30)], decidedOwnersOf: () => owners(several(A, B)) };
  assert.strictEqual(find(sid, over, { pick: B.name }).r.dest, "pm");
  assert.strictEqual(fs.readFileSync(D.recordPath(sid), "utf8"), before, "pm-destination is unchanged");
  assert.strictEqual(path.basename(D.recordPath(sid)), "pm-destination.json", "the default record name");
  const own = D.recordPath(sid, { record: ISSUE_REVIEW });
  assert.strictEqual(path.basename(own), `${ISSUE_REVIEW}.json`);
  assert.strictEqual(path.dirname(own), path.dirname(D.recordPath(sid)));
  assert.strictEqual(D.readRecord(sid, { record: ISSUE_REVIEW }).value.pm_id, B.id);
});
test("the PR contact's choice is reused at rank 1", () => {
  const sid = newSid();
  D.writeRecord(sid, { pm_id: B.id, candidate_ids: [A.id, B.id] });
  const { r } = find(sid, { pmCandidatesOf: () => looked(A, B) });
  assert.deepStrictEqual(brief(r), { dest: "pm", rank: 1, pm: "pm-b", record: OWNER_REVIEW });
});
caseEnd();

caseBegin("a-failed-lookup-is-not-nobody", "bin/lib/issue-review-pm.js");
test("a-failed-lookup-is-not-nobody: it ends the search with a reason and never goes on to the next rank", () => {
  const boom = () => { throw new Error("lookup exploded"); };
  const TABLE = [
    ["rank 1 undecided", 1, { pmCandidatesOf: () => ({ decided: false, cands: [], undecided: [], reason: "owner-error" }) }],
    ["rank 1 partly undecided", 1, { pmCandidatesOf: () => ({ decided: true, cands: [A], undecided: [ref(9)], reason: "" }) }],
    ["rank 1 throws", 1, { pmCandidatesOf: boom }],
    ["rank 2 whole lookup", 2, { ownRefsOf: () => [ref(30)], decidedOwnersOf: () => ({ ok: false, reason: "timeout" }) }],
    ["rank 2 one issue", 2, { ownRefsOf: () => [ref(30), ref(31)], decidedOwnersOf: () => owners(held(B), { ok: false, reason: "forge-error" }) }],
    ["rank 2 throws", 2, { ownRefsOf: () => [ref(30)], decidedOwnersOf: boom }],
    ["rank 3 throws", 3, { pml2Of: boom }],
    ["rank 3 state unreadable", 3, { pml2Of: () => ({ repo: REPO, pml2: null, unreadable: ["x.json"] }) }],
  ];
  for (const [name, rank, over] of TABLE) {
    const { d, r } = find(newSid(), rank === 3 ? over : { ...pml2, ...over });
    assert.deepStrictEqual([r.dest, r.rank, r.pm], ["failed", rank, null], name);
    assert.ok(typeof r.reason === "string" && r.reason !== "", `${name}: a reason`);
    if (rank < 3) assert.deepStrictEqual(d.ran("pml2Of"), [], `${name}: no later rank`);
  }
});
caseEnd();

caseBegin("a-pm-session-selects-no-pm", "bin/lib/issue-review-pm.js");
test("a-pm-session-selects-no-pm: pml1 and pml2 go to the Anthropic reviewer; a retired PM is an ordinary session", () => {
  const one = { pmCandidatesOf: () => looked(A) };
  for (const role of ["pml1", "pml2"]) {
    const { d, r } = find(newSid(), { ...one, roleOf: () => role });
    assert.deepStrictEqual([r.dest, r.pm, r.reason], ["skip", null, "pm-session"], role);
    assert.deepStrictEqual(d.calls.map((c) => c[0]), ["roleOf"], `${role}: no lookup runs`);
  }
  for (const role of ["workflow", { role: "retired", level: "pml1" }, { role: "retired", level: "pml2" }]) {
    assert.strictEqual(find(newSid(), { ...one, roleOf: () => role }).r.dest, "pm", JSON.stringify(role));
  }
});
caseEnd();

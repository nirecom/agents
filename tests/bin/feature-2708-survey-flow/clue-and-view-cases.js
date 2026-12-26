"use strict";
// prefilter.js (which issues look suspicious) and the pure parts of approval-view.js (#2708).

const assert = require("node:assert/strict");
const F = require("./fixture");

const at = "2026-01-02T03:04:05Z";
const pr = (over) => ({ title: "PR", body: "", state: "OPEN", createdAt: at, ...over });
const move = (p, state, target = null) => [p, { path: p, state, target, reason: "" }];
const MOVES = new Map([move("bin/old-name.js", "moved", "bin/new-name.js"), move("bin/alpha.js", "exists"), move("bin/lost.js", "gone")]);
const BODIES = {
  70: "Nothing here.",
  71: "Same root as #80.",
  72: "Follow-up of #81.",
  73: "See bin/old-name.js for the call.",
  74: "Another text.",
  75: "Related: #82 and #83, still open.",
  76: "The attempt in #84 was dropped.",
  77: "After #80 the call moved; it was in bin/old-name.js.",
  78: "See bin/alpha.js; the other repo has other/repo#80.",
};
const CLUES = [
  { name: "a commit refers to the issue", n: 70, want: ["commit-ref"] },
  { name: "it refers to a closed issue", n: 71, want: ["closed-issue-ref"] },
  { name: "it refers to a merged PR", n: 72, want: ["merged-pr-ref"] },
  { name: "a path in it moved", n: 73, want: ["moved-path"] },
  { name: "tier-2 found it", n: 74, want: ["tier-2"] },
  { name: "what it refers to is open", n: 75, want: [] },
  { name: "the PR it refers to was closed without a merge", n: 76, want: [] },
  { name: "two clues at once", n: 77, want: ["closed-issue-ref", "moved-path"] },
  { name: "a path that exists and another repo's issue", n: 78, want: [] },
];

// tier2 takes the rows classifyIssue of scan-stale-paths.js returns.
async function search(fail, bash) {
  const { findSuspicious } = F.load("prefilter.js");
  const { root, head } = F.repo();
  const issues = Object.entries(BODIES).map(([n, body]) => ({ number: Number(n), title: `Issue ${n}`, body, state: "OPEN", labels: [], createdAt: at }));
  const world = {
    issues: { ...Object.fromEntries(issues.map((i) => [i.number, F.issue(i.number, { body: i.body })])), 80: F.issue(80, { state: "CLOSED" }), 82: F.issue(82) },
    prs: { 81: pr({ state: "MERGED", mergedAt: at, mergeCommit: head }), 83: pr(), 84: pr({ state: "CLOSED" }) },
    fail,
  };
  const io = F.unitIo(world, bash);
  const tier2 = [{ number: 74, status: "stale", missing: 1, total: 1, tokensCsv: "bin/lost.js" }];
  const got = await findSuspicious({ issues, moves: MOVES, tier2, repo: F.REPO, repoRoot: root }, io);
  return { got, io, head, reasons: (n) => [...(got.reasons.get(n) || [])].sort() };
}

async function clues() {
  const { got, io, head, reasons } = await search([]);
  for (const { name, n, want } of CLUES) assert.deepEqual(reasons(n), want, `${name}\n${io.why()}`);
  assert.deepEqual(got.errors, [], io.why());
  assert.equal(got.commitIndex.get(70).length, 1, "the commit is indexed under the issue it names");
  assert.ok(head.startsWith(got.commitIndex.get(70)[0]), "the index holds the commit");
  assert.equal(io.seen.filter((c) => c.cmd === "git" && c.args.includes("log")).length, 1, "the history is read once");
}

const LOST = [
  { name: "GitHub does not answer", fail: [{ match: "." }], git: null, error: "ref-state-failed", still: { 70: ["commit-ref"], 73: ["moved-path"], 74: ["tier-2"] }, gone: 71 },
  { name: "git log fails", fail: [], git: { git: () => ({ status: 128, stderr: "fatal" }) }, error: "git-log-failed", still: { 71: ["closed-issue-ref"], 73: ["moved-path"], 74: ["tier-2"] }, gone: 70 },
];
async function lostClueIsReported() {
  for (const { name, fail, git, error, still, gone } of LOST) {
    const { got, reasons } = await search(fail, git || {});
    assert.deepEqual(got.errors, [error], `${name}: the lost clue is reported`);
    for (const [n, want] of Object.entries(still)) assert.deepEqual(reasons(Number(n)), want, `${name}: #${n} keeps its other clue`);
    assert.deepEqual(reasons(gone), [], `${name}: #${gone} gets no clue nobody read`);
  }
}

const candidate = (number, category, over) => ({
  schema_version: 1, number, title: `Issue ${number}`, state: "pending", source: category === "tier-1" ? "tier-1" : "semantic", category, operation: "completed",
  confidence: "high", ...(category === "tier-1" ? {} : { verification_level: "deep" }), survey_id: null, created_at: at, reason: "Reason recorded by the fixture.", comment: "",
  evidence: { prs: [], issues: [], commits: [], files: [], tests: [], paths: [], children: [], body_quote: "" }, merge_into: null, done: [], remaining: [],
  fingerprint: "0".repeat(64), owner: null, declined_at: null, execution: null, last_failure: null, ...over,
});

function questionOrder() {
  const { buildQuestions } = F.load("approval-view.js");
  const shuffled = [["tier-1", 9], ["7", 8], ["3", 5], ["1", 7], ["3", 4], ["6", 3], ["2", 2], ["5", 6], ["4", 1]].map(([c, n]) => candidate(n, c));
  const cases = [
    { name: "every category", input: shuffled, want: [["1", [7]], ["2", [2]], ["3", [4, 5]], ["4", [1]], ["5", [6]], ["6", [3]], ["7", [8]], ["tier-1", [9]]] },
    { name: "a category without a candidate is not asked", input: [candidate(2, "tier-1"), candidate(1, "5")], want: [["5", [1]], ["tier-1", [2]]] },
    { name: "no candidate, no question", input: [], want: [] },
  ];
  for (const { name, input, want } of cases) {
    const got = buildQuestions(input);
    assert.deepEqual(got.map((q) => [q.category, [...q.numbers].sort((a, b) => a - b)]), want, name);
    assert.ok(got.every((q) => typeof q.question === "string" && q.question.trim() !== ""), `${name}: each question has a text`);
  }
}

function scopeComment() {
  const { buildComment, SCOPE_DONE_HEADING, SCOPE_REMAINING_HEADING } = F.load("approval-view.js");
  const c = candidate(5, "5", { operation: "scope-reduce", done: ["First part shipped", "Second part shipped"], remaining: ["Third part is open"] });
  const lines = buildComment(c).split(/\r?\n/);
  const [done, remaining] = [SCOPE_DONE_HEADING, SCOPE_REMAINING_HEADING].map((h) => lines.indexOf(h));
  assert.ok(done >= 0 && remaining > done, "both headings stand on a line of their own, done first");
  const listed = (from, to) => lines.slice(from + 1, to).filter((l) => /^\s*[-*] /.test(l)).map((l) => l.replace(/^\s*[-*] /, ""));
  assert.deepEqual([listed(done, remaining), listed(remaining)], [c.done, c.remaining], "each item is a bullet under its heading");
  assert.equal(buildComment(c), buildComment(structuredClone(c)), "the shown and the posted comment are the same");
}

// What the run writes besides the comment that the screen shows in full.
const WRITES = [
  { operation: "completed", category: "1", want: [/comment/] },
  { operation: "cancelled", category: "7", want: [/label/, /status:cancelled/, /comment/] },
  { operation: "migrated", category: "4", want: [/label/, /status:migrated/, /comment/], over: { merge_into: { number: 9, overlap: "full", explanation: "Part of it." } } },
];
function tellsEveryWrite() {
  const { renderPresentation } = F.load("approval-view.js");
  const screen = (c, post) => renderPresentation({
    checkout: { ok: true }, boardAvailable: true, approvable: [{ candidate: c, recheck: { parent: null, post, userBlock: false } }], displayOnly: [], partial: [],
  }).split("\n");
  for (const { operation, category, want, over } of WRITES) {
    const line = screen(candidate(1, category, { operation, ...over }), null).find((l) => l.includes(`${operation}(`)) || "";
    for (const write of want) assert.match(line, write, `${operation}: the line of the operation names the write`);
  }
  const post = F.load("rewrite-paths.js").rewriteIssue({ title: "Issue 2", body: BODIES[73] }, MOVES);
  const [text, ...added] = post.body.split("\n").filter((l) => l !== "");
  assert.deepEqual([text, added.length], ["See bin/new-name.js for the call.", 1], "the rewrite adds one line to the body");
  const c = candidate(2, "6", { operation: "rewrite-paths" });
  const lines = screen({ ...c, evidence: { ...c.evidence, paths: [MOVES.get("bin/old-name.js")] } }, post);
  assert.ok(lines.some((l) => l.includes("bin/old-name.js") && l.includes("bin/new-name.js")), lines.join("\n"));
  assert.ok(lines.some((l) => l.includes(added[0]) && l.trim() !== added[0]), `the added line is quoted and explained\n${lines.join("\n")}`);
}

module.exports = { clues, lostClueIsReported, questionOrder, scopeComment, tellsEveryWrite };

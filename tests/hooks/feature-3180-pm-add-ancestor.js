"use strict";
// tests/hooks/feature-3180-pm-add-ancestor.js
// Tests: hooks/pm-session/writer.js, bin/lib/pm-state/overlap.js, bin/lib/pm-state/owner.js
// Tags: TL2, scope:issue-specific, issue-3180, issue-3205, pm-session, user-prompt-submit, forge
// #3180: /pm-add and /pm-init refuse an issue whose ancestor (meta or not) another PM or this PM already
// holds, and the reverse (an issue being added is an ancestor of a held one), including issues passed in the
// same command. The check reads sub-issue chains only (no Project field), fails closed, and refuses while a
// PM state cannot be read. Forge: the writer fixture's fake gh (8000 meta > 8010 meta > 8011; 8100 > 8101; 8400 > 8401).
// TL3 gap: the chains come from the fake gh, not from a real GitHub sub-issue tree.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-ancestor-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const W = require("./feature-2941-pm-writer/fixture");
const { P } = W;
const DONE = { version: 1, local_done_at: "2026-12-01T00:00:00.000Z", notes_done_at: "2026-12-01T00:00:00.000Z", done_at: "2026-12-01T00:00:00.000Z" };
// each case: an empty pinned state dir with the PM id migration recorded as done.
const isolated = (fn) => () => W.alone(() => {
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify(DONE));
  try { return fn(); } finally { W.G.mode(null); }
});
const seed = (id, name, issues) => { const sid = W.nextSid(); P.seedPm(sid, P.pm({ id, name, issues })); return sid; };
const mine = (issues) => seed("pm-mmmmmmmmmm", "PM-me", issues);
const theirs = (issues) => seed("pm-oooooooooo", "PM-oth", issues);
const fresh = () => { const sid = W.nextSid(); P.seedState(sid); return sid; };
const add = (sid, args) => W.write(sid, P.wrapped("pm-add", `${args} ancestor check`));
const init = (args) => { const sid = fresh(); return { sid, r: W.write(sid, P.wrapped("pm-init", `PM-new ${args}`)) }; };
const accepted = (r) => !W.blocked(r) && !r.threw;
// overlapText(add, held, name) — the refusal sentence #<add> overlaps #<held> (PM <name>), repo prefix optional.
const overlapText = (a, h, name) => new RegExp(`#${a} overlaps (?:o/r)?#${h} \\(PM ${name}\\)`);
const fieldQueries = (r) => W.G.queries().slice(W.G.calls() - r.calls).filter((q) => /fieldValueByName|ProjectV2ItemFieldValue|projectItems/.test(q));

caseBegin("pm-ancestor-refusals", "hooks/pm-session/writer.js");
test("F1 /pm-add of a child of an issue this PM holds is refused with the drop-and-retry exit", isolated(() => {
  const sid = mine([8100]);
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.match(r.block, overlapText(8101, 8100, "PM-me"), r.block);
  assert.match(r.block, /retry/i, r.block);
  assert.ok(!r.block.includes("/pm-remove"), r.block);
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8100]);
}));
test("F5 /pm-add of a grandchild whose meta two levels up this PM holds is refused, naming the meta and the PM", isolated(() => {
  const sid = mine([8000]);
  const before = P.readPm(sid);
  const r = add(sid, "#8011");
  W.assertBlocked(r);
  assert.match(r.block, overlapText(8011, 8000, "PM-me"), r.block);
  assert.match(r.block, /retry/i, r.block);
  assert.deepStrictEqual(P.readPm(sid), before, "the refused add changed the PM state");
}));
test("F2 /pm-add of a child of a plain issue another PM holds is refused with the /pm-remove-in-that-PM exit", isolated(() => {
  theirs([8100]);
  const sid = mine([8500]);
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.match(r.block, overlapText(8101, 8100, "PM-oth"), r.block);
  assert.ok(r.block.includes("/pm-remove") && r.block.includes("PM-oth"), r.block);
  assert.deepStrictEqual(fieldQueries(r), [], "the overlap check read the Project field");
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8500]);
}));
test("F2 /pm-init with a child of another PM's plain issue is refused the same way", isolated(() => {
  theirs([8400]);
  const { sid, r } = init("#8401");
  W.assertBlocked(r);
  assert.match(r.block, overlapText(8401, 8400, "PM-oth"), r.block);
  assert.ok(!P.readPm(sid));
}));
test("F3 /pm-add of the parent of an issue this PM holds is refused with the remove-the-child-first exit", isolated(() => {
  const sid = mine([8101]);
  const r = add(sid, "#8100");
  W.assertBlocked(r);
  assert.match(r.block, overlapText(8100, 8101, "PM-me"), r.block);
  assert.match(r.block, /\/pm-remove[^\n]*#8101|#8101[^\n]*\/pm-remove/, r.block);
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8101]);
}));
test("F3 /pm-init with the parent of another PM's issue is refused downward naming that PM", isolated(() => {
  theirs([8401]);
  const { sid, r } = init("#8400");
  W.assertBlocked(r);
  assert.match(r.block, overlapText(8400, 8401, "PM-oth"), r.block);
  assert.ok(!P.readPm(sid));
}));
test("F4 a parent and its child passed in one command are refused with the drop-the-child exit, even with no PM held", isolated(() => {
  const { sid, r } = init("#8100 #8101");
  W.assertBlocked(r);
  assert.match(r.block, /#8101 overlaps (?:o\/r)?#8100|#8100 overlaps (?:o\/r)?#8101/, r.block);
  assert.match(r.block, /retry/i, r.block);
  assert.ok(!P.readPm(sid));
}));
caseEnd();

caseBegin("pm-ancestor-free-and-skip", "hooks/pm-session/writer.js");
test("P1 an issue whose ancestor nobody holds is added", isolated(() => {
  theirs([8500]);
  const sid = mine([8501]);
  const r = add(sid, "#8101");
  assert.ok(accepted(r), W.brief(r));
  assert.deepStrictEqual(W.nums(P.readPm(sid)).sort(), [8101, 8501]);
}));
test("P2 with no PM holding anything and one issue added, the check is skipped (no forge read can refuse it)", isolated(() => {
  W.G.mode("fail");
  const { sid, r } = init("#8101");
  assert.ok(accepted(r), W.brief(r));
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8101]);
}));
caseEnd();

caseBegin("pm-ancestor-fail-closed", "hooks/pm-session/writer.js");
test("X1 an ancestor chain that cannot be read refuses the add when this PM already holds an issue", isolated(() => {
  const sid = mine([8500]);
  W.G.mode("fail");
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8500]);
}));
test("X1 two issues in one command are checked even with nothing held, so a failed read refuses them", isolated(() => {
  W.G.mode("fail");
  const { sid, r } = init("#8401 #8501");
  W.assertBlocked(r);
  assert.ok(!P.readPm(sid));
}));
test("X2 a PM state that cannot be read refuses the add, naming the file and the fix-or-delete exit", isolated(() => {
  const sid = mine([8500]);
  const bad = W.nextSid();
  fs.writeFileSync(P.statePath(bad), "{ not json");
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.ok(r.block.includes(path.basename(P.statePath(bad))), r.block);
  assert.match(r.block, /fix/i, r.block);
  assert.match(r.block, /delete|remove the file/i, r.block);
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8500]);
}));
caseEnd();

caseBegin("pm-owner-gitlab-direct-only", "bin/lib/pm-state/owner.js");
// G1: GitLab has no sub-issue chain here, so the owner is the direct holder only; GitHub walks the chain.
test("G1 on GitLab an issue's owner is its direct holder only: the parent's holder is not its owner and no chain is read", isolated(() => {
  const { resolveOwnersBatch } = P.load("bin/lib/pm-state/owner.js");
  theirs([8100]);
  const refs = [{ repo: "o/r", number: 8101 }, { repo: "o/r", number: 8100 }];
  let reads = 0;
  const fetchAncestorChains = (rs) => { reads++; return { ok: true, results: Object.fromEntries(rs.map((r) => [`o/r#${r.number}`, { ok: true, chain: [{ repo: "o/r", number: 8100 }] }])) }; };
  const gl = resolveOwnersBatch(refs, { forgeKind: "gitlab", homeRepo: "o/r", fetchAncestorChains });
  assert.strictEqual(gl.ok, true, JSON.stringify(gl));
  assert.deepStrictEqual(gl.answers[0], { ok: true, owner: null }, JSON.stringify(gl));
  assert.deepStrictEqual([gl.answers[1].ok, gl.answers[1].owner && gl.answers[1].owner.id], [true, "pm-oooooooooo"], JSON.stringify(gl));
  assert.strictEqual(reads, 0, "GitLab read an ancestor chain");
  const gh = resolveOwnersBatch(refs, { forgeKind: "github", homeRepo: "o/r", fetchAncestorChains });
  assert.strictEqual(gh.answers[0].owner && gh.answers[0].owner.id, "pm-oooooooooo", JSON.stringify(gh));
  assert.strictEqual(reads, 1);
}));
caseEnd();

caseBegin("pm-find-overlap-both", "bin/lib/pm-state/overlap.js");
// chainOf from a fixed parent map: 1 > 2 > 3; 10 > 11. A chain is the ancestors nearest first.
const PARENT = { 2: 1, 3: 2, 11: 10 };
const chainOf = (ref) => { const out = []; for (let n = PARENT[ref.number]; n; n = PARENT[n]) out.push({ repo: "o/r", number: n }); return { ok: true, chain: out }; };
const ref = (n) => ({ repo: "o/r", number: n });
const held = (n, own) => ({ issue: ref(n), id: own ? "pm-mmmmmmmmmm" : "pm-oooooooooo", name: own ? "PM-me" : "PM-oth", own: Boolean(own) });
test("O1 findOverlapBoth sees a held ancestor two levels up, a held descendant, and overlap among the adds", () => {
  const { findOverlapBoth } = P.load("bin/lib/pm-state/overlap.js");
  assert.strictEqual(typeof findOverlapBoth, "function", "overlap.js does not export findOverlapBoth");
  const up = findOverlapBoth([ref(3)], [held(1, false)], chainOf);
  assert.strictEqual(up.ok, false, JSON.stringify(up));
  assert.ok(JSON.stringify(up).includes("PM-oth"), JSON.stringify(up));
  const down = findOverlapBoth([ref(1)], [held(3, true)], chainOf);
  assert.strictEqual(down.ok, false, JSON.stringify(down));
  const among = findOverlapBoth([ref(10), ref(11)], [], chainOf);
  assert.strictEqual(among.ok, false, JSON.stringify(among));
  assert.deepStrictEqual(findOverlapBoth([ref(11)], [held(3, false)], chainOf), { ok: true });
});
caseEnd();

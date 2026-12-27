"use strict";
// Tests: bin/github-issues/find-companion-issues/main.js, bin/github-issues/find-companion-issues/limits.js, bin/github-issues/find-companion-issues/gh-client.js
// Tags: companion-issues, find-companion-issues, limits, deadline, TL2, scope:issue-specific
// #1682: the extraction always ends, within its call and time limits, and says which limit it hit. The limits are
// shortened through COMPANION_LIMITS; gh and wip-state.sh are fakes (feature-1682-companion/world.js).
// TL3 gap (what this test does NOT catch):
// - the latency of the real gh, and whether the real limits suffice for a real repository;
// - the calls the real wip-state.sh check-many makes for the count it reports.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { createWorld, span, refs, issues, PRIMARY } = require("./feature-1682-companion/world");

const ROOT = path.join(__dirname, "..", "..");
const restore = isolate();
const world = createWorld();
after(() => { world.remove(); restore(); });

const limitsModule = () => require("../../bin/github-issues/find-companion-issues/limits");
const clientModule = () => require("../../bin/github-issues/find-companion-issues/gh-client");
const primary = (patch) => ({ [PRIMARY]: { title: "Plain topic", body: "", ...patch } });
const xrefStore = (numbers, more) => ({ issues: { ...primary({ body: refs(numbers) }), ...issues(numbers) }, ...more });
const numbersOf = (r) => r.rows.map((x) => x.number);

caseBegin("limits-load-and-override", "bin/github-issues/find-companion-issues/limits.js");
test("loadLimits overrides single keys and rejects anything it does not know", () => {
  const { loadLimits, DEFAULTS } = limitsModule();
  assert.deepEqual({ ...loadLimits({}) }, { ...DEFAULTS });
  assert.ok(Object.isFrozen(loadLimits({})));
  assert.deepEqual({ ...loadLimits({ COMPANION_LIMITS: '{"searchCalls":2}' }) }, { ...DEFAULTS, searchCalls: 2 });
  const cases = [
    { name: "invalid JSON", input: "{" },
    { name: "not an object", input: "[1]" },
    { name: "unknown key", input: '{"searchCall":2}' },
    { name: "zero", input: '{"searchCalls":0}' },
    { name: "negative", input: '{"searchCalls":-1}' },
    { name: "fraction", input: '{"searchCalls":1.5}' },
    { name: "string", input: '{"searchCalls":"2"}' },
  ];
  for (const { name, input } of cases) assert.throws(() => loadLimits({ COMPANION_LIMITS: input }), undefined, name);
});
test("the parts of the call budget add up to the total", () => {
  const d = limitsModule().DEFAULTS;
  assert.equal(d.fixedCalls + d.primaryCommentCalls + d.candidateCalls + d.candidateCommentCalls + d.wipCalls + d.searchCalls, d.ghTotal);
  assert.ok(d.batchSize * d.candidateCalls >= d.candidateMax, "the batches cover the candidate cap");
});
caseEnd();

caseBegin("limits-time-bounds-are-ordered", "bin/github-issues/find-companion-issues/limits.js");
test("search < candidates < total < outer stop < backstop < 110 s", () => {
  const script = path.join(ROOT, "skills/clarify-intent/scripts/precheck-companions.sh").replace(/\\/g, "/");
  const env = { ...process.env };
  delete env.COMPANION_OUTER_STOP_SEC;
  delete env.COMPANION_OUTER_TIMEOUT_SEC;
  const r = spawnSync("bash", [script, "--print-limits"], { cwd: world.dir, env, encoding: "utf8", timeout: 20000, windowsHide: true });
  assert.equal(r.status, 0, "feature missing: precheck-companions.sh --print-limits");
  const sec = (key) => Number(new RegExp(`^${key}=(\\d+)\\r?$`, "m").exec(r.stdout)[1]);
  const d = limitsModule().DEFAULTS;
  const chain = [d.ghCallMs, d.searchDeadlineMs, d.candidateDeadlineMs, d.totalDeadlineMs, sec("OUTER_STOP_SEC") * 1000, sec("OUTER_TIMEOUT_SEC") * 1000, 110000];
  for (let i = 1; i < chain.length; i++) assert.ok(chain[i - 1] < chain[i], `bound ${i}: ${chain.join(" < ")}`);
});
caseEnd();

caseBegin("limits-gh-client-slots-and-deadlines", "bin/github-issues/find-companion-issues/gh-client.js");
test("the client starts no gh past a slot or a deadline and never waits past the phase", async () => {
  const limits = { ...limitsModule().DEFAULTS, searchCalls: 2 };
  let now = 1000;
  const started = [];
  const run = async (cmd, args, opts) => { started.push(opts.deadlineMs); return { code: 0, timedOut: false, stdout: "[]", stderr: "" }; };
  const client = clientModule().createGhClient({ limits, startedAt: 1000, env: { ...process.env }, now: () => now, run, stop: async () => {} });
  const search = () => client.call("search", ["issue", "list"], {});
  const first = await search();
  assert.deepEqual([first.ok, first.stdout], [true, "[]"]);
  now = 1000 + limits.searchDeadlineMs - 700;
  assert.equal((await search()).ok, true);
  assert.deepEqual(started, [limits.ghCallMs, 700]);
  assert.equal((await search()).reason, "call-cap");
  now = 1000 + limits.candidateDeadlineMs + 1;
  assert.equal((await client.call("candidates", ["api", "graphql"], { input: "{}" })).reason, "deadline");
  assert.equal(started.length, 2);
  client.addExternal(5);
  const counts = client.counts();
  assert.equal(counts.total, 7);
  assert.equal(counts.byPhase.search, 2);
});
test("the client tells a stopped gh from a failed one and stops through its own stop", async () => {
  let stops = 0;
  const make = (run) => clientModule().createGhClient({
    limits: limitsModule().DEFAULTS, startedAt: 0, env: { ...process.env }, now: () => 0, run, stop: async () => { stops++; },
  });
  const failed = await make(async () => ({ code: 1, timedOut: false, stdout: "part", stderr: "x" })).call("fixed", ["repo", "view"], {});
  assert.deepEqual([failed.ok, failed.reason, failed.stdout], [false, "gh-failed", "part"]);
  assert.equal(stops, 0);
  const slow = async (cmd, args, opts) => { await opts.kill({ pid: 1 }); return { code: null, timedOut: true, stdout: "", stderr: "" }; };
  const late = await make(slow).call("fixed", ["repo", "view"], {});
  assert.deepEqual([late.ok, late.reason], [false, "gh-call-timeout"]);
  assert.ok(stops > 0);
});
caseEnd();

// 30 identifiers in the title, each search finding #100 itself and #202; #201 is known without any search.
const WORDS = span(10, 30).map((n) => `generic${n}`);
let wideRun = null;
const wide = () => {
  wideRun = wideRun || world.run({
    issues: { ...primary({ title: WORDS.join(" "), body: "#201 pine.sh" }), ...issues([201, 202], { body: "pine.sh" }) },
    search: Object.fromEntries(WORDS.map((w) => [w, [PRIMARY, 202]])), wip: { ghCalls: 7 },
  }, { identifiers: WORDS });
  return wideRun;
};

caseBegin("limits-thirty-generic-words-stay-within-the-cap", "bin/github-issues/find-companion-issues/main.js");
test("a title of 30 identifiers uses its search slot up and candidates and WIP still run", () => {
  const { DEFAULTS } = limitsModule();
  const r = wide();
  assert.equal(r.status, 3, r.stderr);
  assert.equal(r.gh("search").length, DEFAULTS.searchCalls);
  assert.deepEqual([r.codes, r.reasons], [["call-cap"], ["call-cap"]]);
  assert.deepEqual(r.rows.map((x) => [x.number, x.wip]), [[201, "checked"], [202, "checked"]]);
  assert.ok(r.reported <= DEFAULTS.ghTotal, `${r.reported} calls`);
});
test("the reported count is every gh started plus what the WIP check reports", () => {
  const r = wide();
  assert.equal(r.reported, r.gh().length + 7);
  assert.deepEqual(r.wip.map((w) => w.ghMax), [limitsModule().DEFAULTS.wipCalls]);
});
test("the primary is read once and never as a candidate", () => {
  const r = wide();
  assert.equal(r.gh("primary").length, 1);
  assert.equal(r.gh("batch").filter((c) => c.numbers.includes(PRIMARY)).length, 0);
});
caseEnd();

caseBegin("limits-a-hung-gh-is-stopped-and-the-run-goes-on", "bin/github-issues/find-companion-issues/main.js");
test("one unresponsive search ends in gh-call-timeout and the next search still counts", async () => {
  const r = world.run({
    issues: { ...primary({ title: "harbor meadow", body: "pine.sh" }), ...issues([201], { body: "pine.sh" }) },
    search: { meadow: [201] }, rules: [{ kind: "search", tok: "harbor", do: "hang", ms: 20000 }],
  }, { identifiers: ["harbor", "meadow"], limits: { ghCallMs: 4000 } });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(r.codes, ["gh-call-timeout"]);
  assert.deepEqual(numbersOf(r), [201]);
  const hung = r.gh("search").find((c) => c.tok === "harbor").pid;
  const alive = () => { try { process.kill(hung, 0); return true; } catch { return false; } };
  for (let i = 0; i < 20 && alive(); i++) await new Promise((done) => { setTimeout(done, 100); });
  assert.equal(alive(), false, "the fake gh is still running");
  assert.deepEqual(fs.readdirSync(world.tmp), [], "temporary directories left behind");
});
caseEnd();

caseBegin("limits-deadlines-keep-what-was-confirmed", "bin/github-issues/find-companion-issues/main.js");
test("past the search deadline no search starts and the known candidates come out", () => {
  const store = { issues: { ...primary({ title: "harbor", body: "#201" }), ...issues([201, 202]) }, search: { harbor: [202] } };
  const r = world.run(store, { identifiers: ["harbor"], limits: { searchDeadlineMs: 1 } });
  assert.equal(r.status, 3, r.stderr);
  assert.equal(r.gh("search").length, 0);
  assert.deepEqual([r.codes, r.reasons, numbersOf(r)], [["deadline"], ["deadline"], [201]]);
});
test("a batch cut by the candidate deadline leaves the first batch and the WIP check in place", () => {
  const r = world.run(xrefStore(span(201, 25), { rules: [{ kind: "batch", number: 225, do: "hang", ms: 40000 }] }), { limits: { candidateDeadlineMs: 8000 } });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(r.rows.map((x) => [x.number, x.wip]), span(201, 5).map((n) => [n, "checked"]));
  assert.deepEqual([r.unreadable, r.rest], [span(221, 5), []]);
  assert.ok(r.ms < 35000, `${r.ms} ms`);
});
test("a WIP check cut by the total deadline keeps the rows it printed", () => {
  const r = world.run(xrefStore([201, 202], { wip: { stopAfter: 1, hangMs: 45000 } }), { limits: { totalDeadlineMs: 8000 } });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(r.rows.map((x) => [x.number, x.wip]), [[201, "checked"], [202, "unverified"]]);
  assert.ok(r.codes.includes("wip-unverified"), r.stdout);
  assert.equal(r.log.filter((l) => l.tool === "wip-finished").length, 0);
  assert.equal(r.reported, r.gh().length + limitsModule().DEFAULTS.wipCalls, "an unreadable WIP count is taken as the whole slot");
});
caseEnd();

caseBegin("limits-each-cut-off-has-its-code", "bin/github-issues/find-companion-issues/main.js");
test("a failed search, a full search page and too many candidates each give one NOTICE and exit 3", () => {
  const found = { body: "pine.sh" };
  const title = primary({ title: "harbor", body: "#201 pine.sh" });
  const cases = [
    { name: "gh-failed", store: { issues: { ...title, ...issues([201]) }, rules: [{ kind: "search", do: "fail" }] }, want: [201] },
    { name: "search-truncated", store: { issues: { ...title, ...issues(span(201, 50), found) }, search: { harbor: span(201, 50) } }, want: span(201, 5) },
    { name: "candidate-cap", store: xrefStore(span(201, 5)), limits: { candidateMax: 3 }, want: span(201, 3) },
  ];
  for (const { name, store, limits, want } of cases) {
    const r = world.run(store, { identifiers: ["harbor"], limits });
    assert.deepEqual([r.status, r.codes, r.reasons, numbersOf(r)], [3, [name], [name], want], name);
  }
});
test("the cut at --max-candidates is no cut-off", () => {
  const r = world.run(xrefStore([201, 202, 203]), { args: ["--max-candidates", "2"] });
  assert.deepEqual([r.status, r.codes, r.reasons, numbersOf(r)], [0, [], [], [201, 202]], r.stderr);
  assert.deepEqual(r.wip.map((w) => w.need), [2]);
});
caseEnd();

caseBegin("limits-bad-limits-are-a-usage-error", "bin/github-issues/find-companion-issues/main.js");
test("an unreadable COMPANION_LIMITS exits 2 before any gh call", () => {
  const r = world.run(xrefStore([201]), { env: { COMPANION_LIMITS: "{" } });
  assert.deepEqual([r.status, r.stdout, r.gh().length], [2, "", 0]);
});
caseEnd();

"use strict";
// Results that arrive late, and the runs of pipeline.js that stop early (#2708).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const F = require("./fixture");
const S = require("./survey-cases");
const { result } = F;

// The quote in the body keeps a semantic result for it valid: only the rule under test can refuse it.
const metaParent = (n, child, childState = "CLOSED") => ({ [n]: S.dummy(n, { children: [child], labels: ["meta"] }), [child]: F.issue(child, { state: childState, parent: n }) });
const kept = (w) => ({ ...F.state(w), presentations: null, candidates: F.files(F.storePath(w, "candidates")) });
const fiveHoursAgo = () => new Date(Date.now() - 5 * 3600000).toISOString();
function ageApproval(w, n) {
  const c = F.candidate(w, n);
  assert.equal(c.state, "approved", `#${n}: there is an approval to age`);
  F.writeJson(F.storePath(w, "candidates", `${n}.json`), { ...c, owner: { ...c.owner, since: fiveHoursAgo() } });
}

const afterClose = F.scenario(async () => {
  const { w, d } = await S.mixed();
  const f = F.fork(w);
  const before = kept(f);
  F.writeResult(d, [result.valid(11), result.dummy(13), result.dummy(16), result.valid(20)]);
  const r = await F.ok(f, "ingest", ["--survey", d.survey]);
  return { before, after: kept(f), r };
});
async function resultAfterClose() {
  const { before, after, r } = await afterClose();
  assert.deepEqual(after, before, `a result for a closed survey changes nothing\n${r.why}`);
  const counts = r.all("COUNTS:");
  if (counts.length) assert.equal(F.counts(r).deep, 0, r.why);
  assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], ["done", "survey-closed"], `#11 and #20 wait, but no approval follows\n${r.why}`);
}

// #11 and #20 are pending and #13 would become a candidate, so going on in either run would show.
const strayed = F.scenario(async () => {
  const { w, d } = (await S.second()).open;
  F.writeResult(d,[result.dummy(13), result.valid(17)]);
  const before = kept(w);
  const foreign = await F.ok(w, "ingest", ["--survey", d.survey], { sid: F.nextSid() });
  const between = kept(w);
  const state = F.state(w);
  state.surveys[d.survey].started_at = fiveHoursAgo();
  F.writeJson(F.storePath(w, "state.json"), state);
  return { w, before, foreign, between, expired: await F.ok(w, "ingest", ["--survey", d.survey]), after: kept(w) };
});
async function strayedSurveyIsRefused() {
  const { w, before, foreign, between, expired, after } = await strayed();
  assert.deepEqual([Object.keys(before.candidates), Object.keys(before.surveys).length], [["11.json", "20.json"], 1]);
  assert.deepEqual([foreign.kv("ACTION"), foreign.kv("REASON")], ["done", "other-session"], foreign.why);
  assert.deepEqual(between, before, `another session's survey stays as it is\n${foreign.why}`);
  assert.deepEqual([expired.kv("ACTION"), expired.kv("REASON")], ["done", "survey-closed"], expired.why);
  assert.deepEqual([after.candidates, after.surveys], [before.candidates, {}], `a result past the four hours makes no candidate\n${expired.why}`);
  for (const n of [13, 17]) assert.deepEqual([S.lastDeep(w, n), S.missed(w, n)], [null, 2], `#${n}: counts as not reached`);
}

// Session A surveys #30..#34; all but #34 are targets of its round. While it runs, session B re-detects
// three of them as tier-1, approves #30 and #31, declines #33 and executes #30. Then A's result arrives.
// GitHub is left untouched, so nothing but the record of B's actions can stop A's result.
const TARGETS = [30, 31, 32, 33];
const overtaken = F.scenario(async () => {
  const w = F.world({ issues: { ...metaParent(30, 130), ...metaParent(31, 131), 32: S.dummy(32), ...metaParent(33, 133), 34: F.issue(34) } });
  F.seedMissed(w, TARGETS);
  const other = { sid: F.nextSid() };
  const d = F.dispatched(await F.begin(w));
  const { round } = F.state(w);
  const second = await F.begin(w, { tier1: [30, 31, 33] }, other);
  const decided = await F.ok(w, "decide", ["--token", second.kv("TOKEN"), "--category", "tier-1", "--answer", "some", "--numbers", "30 31"], other);
  const out = `${w.dir}/claim`;
  fs.mkdirSync(out);
  const claimed = await F.ok(w, "claim", ["30", "--out-dir", out], other);
  const settled = await F.ok(w, "settle", ["30", "--revision", claimed.kv("REVISION"), "--outcome", "done"], other);
  const before = { issues: F.state(w).issues, approved: F.candidate(w, 31), declined: F.candidate(w, 33), executed: F.candidate(w, 30) };
  F.writeResult(d, [result.dummy(30), result.valid(31), result.dummy(32), result.dummy(33), result.valid(34)]);
  const late = await F.ok(w, "ingest", ["--survey", d.survey]);
  return { w, d, round, second, decided, claimed, settled, before, late };
});
async function overtakenSetup() {
  const { d, round, second, decided, claimed, settled, before } = await overtaken();
  assert.deepEqual(d.numbers, [...TARGETS, 34]);
  assert.deepEqual([[...round.targets].sort(), round.done], [TARGETS, []], "A's survey opened a round");
  assert.equal(second.kv("ACTION"), "ask", `issues under survey are not assigned twice\n${second.why}`);
  assert.deepEqual(F.questions(second), [["tier-1", [30, 31, 33]]], second.why);
  assert.equal(decided.kv("ACTION"), "execute", decided.why);
  assert.equal(claimed.kv("CLAIM"), "ok", claimed.why);
  assert.match(settled.all("SETTLED:").join("\n"), /issue=30 state=deleted/, settled.why);
  assert.deepEqual([before.executed, before.approved.state, before.declined.state], [null, "approved", "declined"]);
}
async function overtakenResultIgnored() {
  const { w, d, round, before, late } = await overtaken();
  const now = F.state(w);
  assert.equal(F.candidate(w, 30), null, "an executed candidate is not made again");
  assert.deepEqual(F.candidate(w, 31), before.approved, "the approval stays");
  assert.deepEqual(F.candidate(w, 33), before.declined, "the decline stays");
  for (const n of [30, 31, 33]) assert.deepEqual(now.issues[n], before.issues[n], `#${n}: revision, dates and counts stay`);
  assert.equal(F.candidate(w, 32).state, "pending", "the untouched issue of the same survey is taken");
  for (const n of [32, 34]) assert.equal(S.lastDeep(w, n).survey_id, d.survey, `#${n}: taken`);
  assert.deepEqual(now.round, { ...round, done: [32] }, "a refused result finishes no target; #34 was taken but is no target");
  assert.deepEqual([F.counts(late).deep, F.counts(late)["not-ingested"]], [2, 3], late.why);
  const notes = Object.fromEntries(late.all("REPORT:").map(F.fields).map((r) => [r.issue, r.note]));
  for (const n of [30, 31, 33]) assert.ok(notes[n] && notes[n] !== "-", `#${n}: the report says it was not taken\n${late.why}`);
}

// The dry run starts from a store with work that every other run would touch: an approval past its four
// hours and a leftover temporary file.
const dryRun = F.scenario(async () => {
  const { w } = await S.mixed();
  const f = F.fork(w, { newSession: true });
  F.writeJson(F.storePath(f, "candidates", "11.json"), {
    ...F.candidate(f, 11), state: "approved", owner: { session: F.nextSid(), since: fiveHoursAgo() },
  });
  fs.writeFileSync(F.storePath(f, "state.json.4242.tmp"), "{");
  const before = F.files(f.storeDir);
  const run = await F.begin(f, { tier1: [13], flags: ["--dry-run", "--deep-count", String(S.CARRIED.length)] });
  const unsurveyed = [];
  for (const flag of ["--list-incomplete", "--light"]) unsurveyed.push(await F.begin(f, { flags: ["--dry-run", flag] }));
  const empty = F.world({ issues: { ...metaParent(40, 140), 41: F.issue(41) } });
  const first = await F.begin(empty, { tier1: [40], flags: ["--dry-run", "--survey-only"] });
  return { f, before, after: F.files(f.storeDir), run, unsurveyed, empty, first };
});
async function dryRunWritesNothing() {
  const { f, before, after, run, unsurveyed, empty, first } = await dryRun();
  assert.ok(Object.keys(before).length >= 3, "the store has something to lose");
  assert.deepEqual(after, before, `not one byte of the store changes\n${run.why}`);
  assert.equal(fs.existsSync(empty.storeDir), false, `no store is made\n${first.why}`);
  for (const [w, r] of [[f, run], [empty, first]]) {
    assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], ["done", "dry-run"], r.why);
    assert.deepEqual(F.planFiles(w.sid), [], "no batch file is written");
  }
  const would = run.all("DRY-RUN: would-survey").map(F.fields);
  assert.deepEqual(would.map((x) => Number(x.issue)).sort((a, b) => a - b), S.CARRIED, run.why);
  assert.ok(would.every((x) => ["normal", "retry"].includes(x.slot)), run.why);
  for (const r of unsurveyed) {
    assert.deepEqual([r.kv("REASON"), r.all("DRY-RUN:")], ["dry-run", []], `a run that would not survey announces none\n${r.why}`);
  }
}

// #63 is a tier-1 candidate that the survey leaves out (equal dates: the lower numbers go first).
const surveyOnly = F.scenario(async () => {
  const w = F.world({ issues: { 61: S.dummy(61), 62: F.issue(62), ...metaParent(63, 163) } });
  const d = F.dispatched(await F.begin(w, { tier1: [63], flags: ["--survey-only", "--deep-count", "2"] }));
  F.writeResult(d, [result.dummy(61), result.valid(62)]);
  return { w, d, r: await F.ok(w, "ingest", ["--survey", d.survey]) };
});
async function surveyOnlyAsksNothing() {
  const { w, d, r } = await surveyOnly();
  assert.deepEqual([d.numbers, F.candidate(w, 63).source], [[61, 62], "tier-1"], "#63 is saved but not surveyed");
  assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], ["done", "survey-only"], r.why);
  assert.deepEqual([r.all("QUESTION:"), r.all("TOKEN=")], [[], []], r.why);
  assert.equal((F.state(w).presentations || {})[w.sid], undefined, "no approval screen is on record");
  assert.equal(F.candidate(w, 61).state, "pending", "the candidate waits for a later run");
  assert.deepEqual([F.counts(r).deep, r.all("REPORT:").length], [2, 2], `the tier-1 candidate is neither counted nor reported\n${r.why}`);
}

// Runs of begin that save tier-1 but assign no survey. Of the scanned issues only #70 still qualifies:
// #71 has an open child again, #73 lost its meta label, #74 was closed meanwhile, #75 is too recent.
const NO_SURVEY = [
  { name: "no session", session: "-", flags: [], want: ["done", "no-session"] },
  { name: "incomplete list", flags: ["--list-incomplete"], want: ["done", "list-incomplete"] },
  { name: "--light", flags: ["--light"], want: ["ask", undefined] },
];
const noSurvey = NO_SURVEY.map((c) => F.scenario(async () => {
  const w = F.world({ issues: { ...metaParent(70, 170), ...metaParent(71, 171, "OPEN"), 72: F.issue(72), ...metaParent(73, 173), ...metaParent(74, 174), ...metaParent(75, 175) } });
  w.data.issues[73].labels = [];
  w.data.issues[74].state = "CLOSED";
  w.data.issues[75].createdAt = new Date(Date.now() - 3600000).toISOString();
  w.save();
  return { w, r: await F.begin(w, { tier1: [70, 71, 73, 74, 75], flags: c.flags }, c.session ? { sid: c.session } : {}) };
}));
async function tierOneOnlyRuns() {
  for (const [i, { name, want }] of NO_SURVEY.entries()) {
    const { w, r } = await noSurvey[i]();
    assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], want, `${name}: ${r.why}`);
    assert.equal(r.kv("TIER1_SAVED"), "1", `${name}: ${r.why}`);
    assert.deepEqual(r.all("TIER1-PENDING:").map(F.fields), [{ issue: "70" }], `${name}: ${r.why}`);
    assert.deepEqual(F.candidateNumbers(w), [70], `${name}: candidates`);
    assert.match(r.stderr, /NOTE: .*\b73\b.*\bnot-meta\b/, `${name}: the run says why #73 is left out\n${r.why}`);
    const c = F.candidate(w, 70);
    assert.deepEqual([c.state, c.source, c.category, c.operation], ["pending", "tier-1", "tier-1", "completed"], `${name}: candidate`);
    assert.equal("verification_level" in c, false, `${name}: a tier-1 candidate has no verification level, not even null`);
    if (want[0] === "ask") assert.doesNotMatch(F.shownRow(r, 70, [70]), F.LEVEL, `${name}: nor does its row show one`);
    assert.deepEqual([r.all("DISPATCH="), Object.keys(F.state(w).surveys || {})], [[], []], `${name}: no survey`);
  }
}

const broken = F.scenario(async () => {
  const w = F.world({ issues: { 81: S.dummy(81) } });
  const d = F.dispatched(await F.begin(w));
  F.writeResult(d, [result.dummy(81)]);
  fs.writeFileSync(F.storePath(w, "state.json"), "{\"schema_version\":1,");
  const before = F.files(w.storeDir);
  const refused = await F.pipeline(w, "begin", F.beginArgs(w));
  const untouched = F.files(w.storeDir);
  const repaired = await F.ok(w, "repair");
  const late = await F.ok(w, "ingest", ["--survey", d.survey]);
  return { w, before, refused, untouched, repaired, late };
});
async function brokenStoreStops() {
  const { w, before, refused, untouched, repaired, late } = await broken();
  assert.equal(refused.status, 1, refused.why);
  assert.deepEqual([refused.kv("ACTION"), refused.kv("REASON")], ["done", "store-broken"], refused.why);
  assert.deepEqual(untouched, before, "a broken file is not taken for an empty one");
  const saved = F.fields(repaired.all("REPAIRED:").join("")).file;
  assert.equal(fs.readFileSync(F.storePath(w, saved), "utf8"), "{\"schema_version\":1,", "the broken file is kept under another name");
  assert.deepEqual([F.candidateNumbers(w), F.state(w).issues], [[], {}], `a survey from before the repair is not taken\n${late.why}`);
}

module.exports = {
  metaParent, ageApproval, resultAfterClose, strayedSurveyIsRefused, overtakenSetup, overtakenResultIgnored, dryRunWritesNothing, surveyOnlyAsksNothing, tierOneOnlyRuns, brokenStoreStops,
};

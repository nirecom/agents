"use strict";
// present -> decide of pipeline.js, and the rules every run keeps (#2708).

const assert = require("node:assert/strict");
const F = require("./fixture");
const S = require("./survey-cases");
const { metaParent, ageApproval } = require("./late-and-mode-cases");
const { buildGhSpawn, buildGitSpawn } = require("../../../bin/workflow/lib/workflow-init/spawn-env");
const { result } = F;

const SEVEN = [41, 42, 43];
const states = (w) => Object.fromEntries(F.candidateNumbers(w).map((n) => [n, F.candidate(w, n).state]));
const PENDING = { 41: "pending", 42: "pending", 43: "pending", 44: "pending" };
const decided = (r) => Object.fromEntries(r.all("DECIDED:").map(F.fields).map((x) => [x.issue, x.state]));
const decide = (w, token, category, answer, numbers, over) => F.ok(w, "decide",
  ["--token", token, "--category", category, "--answer", answer, ...(numbers === undefined ? [] : ["--numbers", numbers])], over);

// Three category 7 candidates and one duplicate on one screen; every case below works on its own copy.
const screen = F.scenario(async () => {
  const issues = { 41: S.dummy(41, { children: [141], labels: ["meta"] }), 42: S.dummy(42), 43: S.dummy(43), 44: F.issue(44), 45: F.issue(45), 141: F.issue(141, { state: "CLOSED", parent: 41 }) };
  const w = F.world({ issues });
  const d = F.dispatched(await F.begin(w));
  F.writeResult(d, [...SEVEN.map((n) => result.dummy(n)), result.duplicate(44, 45), result.valid(45)]);
  const r = await F.ok(w, "ingest", ["--survey", d.survey]);
  return { w, r, token: r.kv("TOKEN") };
});

async function screenShowsWhatIsApproved() {
  const { w, r, token } = await screen();
  assert.equal(r.kv("ACTION"), "ask", r.why);
  assert.ok(token, r.why);
  assert.deepEqual(F.questions(r), [["4", [44]], ["7", SEVEN]], r.why);
  assert.deepEqual(states(w), PENDING, "showing a candidate approves nothing");
  const { buildComment } = F.load("approval-view.js");
  for (const n of [...SEVEN, 44]) {
    const c = F.candidate(w, n);
    const comment = buildComment(c).split(/\r?\n/).filter((l) => l.trim() !== "");
    assert.ok(comment.length > 0, `#${n}: there is a comment to post`);
    for (const text of [`#${n}`, w.data.issues[n].title, c.operation, ...comment]) assert.ok(r.stdout.includes(text), `#${n}: the screen shows ${text}\n${r.why}`);
    assert.match(F.shownRow(r, n, [...SEVEN, 44]), /\bdeep\b/, `#${n}: its row shows the verification level`);
  }
}

const allThenDecline = F.scenario(async () => {
  const { w, token } = await screen();
  const f = F.fork(w);
  const first = await decide(f, token, "7", "all");
  const aged = F.fork(f);
  for (const n of SEVEN) ageApproval(aged, n);
  const second = await decide(f, token, "4", "decline");
  return { f, token, first, aged, second, approved: await F.ok(f, "approved") };
});
const tooLate = F.scenario(async () => {
  const { aged, token } = await allThenDecline();
  return { aged, r: await decide(aged, token, "4", "decline") };
});
async function expiredApprovalIsNotExecuted() {
  const { aged, r } = await tooLate();
  assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], ["done", "nothing-to-approve"], r.why);
  assert.deepEqual(states(aged), { 41: "pending", 42: "pending", 43: "pending", 44: "declined" }, "the last answer counts; the approvals past their four hours do not");
}
async function approveAll() {
  const { f, first, second, approved } = await allThenDecline();
  assert.deepEqual(decided(first), { 41: "approved", 42: "approved", 43: "approved" }, first.why);
  assert.equal(first.kv("ACTION"), "ask", `a category is still open\n${first.why}`);
  assert.deepEqual(F.questions(first), [["4", [44]]], first.why);
  assert.deepEqual(decided(second), { 44: "declined" }, second.why);
  assert.equal(second.kv("ACTION"), "execute", second.why);
  assert.match(second.kv("COMMAND"), /close-batch\.sh/, second.why);
  assert.deepEqual(states(f), { 41: "approved", 42: "approved", 43: "approved", 44: "declined" });
  assert.equal(F.candidate(f, 41).owner.session, f.sid, "the approval belongs to this session");
  assert.deepEqual(approved.lines.map(Number), SEVEN, approved.why);
}

// The run stopped right after the last answer: approved candidates are left and there is nothing to show.
const stored = (w) => F.candidateNumbers(w).map((n) => F.candidate(w, n));
const resumed = (run) => F.scenario(async () => {
  const f = F.fork((await allThenDecline()).f);
  const before = stored(f);
  return { before, r: await run(f), after: stored(f) };
});
const sameSession = resumed((f) => F.ok(f, "present"));
const otherSession = resumed((f) => F.ok(f, "present", [], { sid: F.nextSid() }));
const lightBegin = resumed((f) => F.begin(f, { flags: ["--light"] }));
const goesOnToExecute = (scenario) => async () => {
  const { before, r, after } = await scenario();
  assert.deepEqual(before.map((c) => c.state), ["approved", "approved", "approved", "declined"]);
  assert.deepEqual(after, before, "asking again changes no candidate");
  assert.equal(r.kv("ACTION"), "execute", r.why);
  assert.match(r.kv("COMMAND"), /close-batch\.sh/, r.why);
};
async function leavesOtherApprovals() {
  const { before, r, after } = await otherSession();
  assert.deepEqual(before.map((c) => c.state), ["approved", "approved", "approved", "declined"]);
  assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], ["done", "nothing-to-approve"], r.why);
  assert.deepEqual(after, before, "the approval stays with the session that has it");
}

const presentResumes = goesOnToExecute(sameSession);
const lightBeginResumes = goesOnToExecute(lightBegin);

const someOfThem = F.scenario(async () => {
  const { w, token } = await screen();
  const f = F.fork(w);
  return { f, r: await decide(f, token, "7", "some", "41 #43") };
});
async function approveSome() {
  const { f, r } = await someOfThem();
  assert.deepEqual(decided(r), { 41: "approved", 42: "declined", 43: "approved" }, r.why);
  assert.deepEqual(states(f), { 41: "approved", 42: "declined", 43: "approved", 44: "pending" });
  assert.ok(F.candidate(f, 42).declined_at, "a number left out is on record as declined");
}

const nothingApproved = F.scenario(async () => {
  const { w, token } = await screen();
  const f = F.fork(w);
  await decide(f, token, "7", "decline");
  return { f, r: await decide(f, token, "4", "decline") };
});
async function declineAll() {
  const { f, r } = await nothingApproved();
  assert.deepEqual([r.kv("ACTION"), r.kv("REASON")], ["done", "nothing-to-approve"], r.why);
  assert.deepEqual(states(f), { 41: "declined", 42: "declined", 43: "declined", 44: "declined" });
}

const BAD_NUMBERS = [
  { name: "a word among the numbers", input: "41 all", reason: "invalid-numbers" },
  { name: "a separator the format does not have", input: "41;42", reason: "invalid-numbers" },
  { name: "nothing", input: "", reason: "invalid-numbers" },
  { name: "a number nowhere on the screen", input: "41 99", reason: "unknown-number" },
  { name: "a number of another category", input: "41 44", reason: "unknown-number" },
];
const badNumbers = BAD_NUMBERS.map((c) => F.scenario(async () => {
  const { w, token } = await screen();
  const f = F.fork(w);
  return { f, r: await decide(f, token, "7", "some", c.input) };
}));
async function rejectsBadNumbers() {
  for (const [i, { name, reason }] of BAD_NUMBERS.entries()) {
    const { f, r } = await badNumbers[i]();
    assert.deepEqual(r.all("DECIDE-REJECTED:").map(F.fields), [{ category: "7", reason }], `${name}: ${r.why}`);
    assert.deepEqual(decided(r), {}, `${name}: ${r.why}`);
    assert.deepEqual(states(f), PENDING, `${name}: nothing is approved or declined`);
    assert.deepEqual(F.questions(r), [["4", [44]]], `${name}: the same screen does not ask again\n${r.why}`);
  }
}

const tokens = F.scenario(async () => {
  const { w, token } = await screen();
  const f = F.fork(w);
  const foreign = await decide(f, token, "7", "all", undefined, { sid: F.nextSid() });
  const again = await F.ok(f, "present");
  const stale = await decide(f, token, "7", "all");
  const middle = states(f);
  const good = await decide(f, again.kv("TOKEN"), "7", "all");
  return { f, token, again, rejected: { "another session": foreign, "an earlier screen": stale }, middle, good };
});
async function rejectsOtherTokens() {
  const { f, token, again, rejected, middle, good } = await tokens();
  assert.notEqual(again.kv("TOKEN"), token, "each screen has its own token");
  for (const [name, r] of Object.entries(rejected)) {
    assert.deepEqual(r.all("DECIDE-REJECTED:").map(F.fields), [{ category: "7", reason: "token-mismatch" }], `${name}: ${r.why}`);
    assert.deepEqual(decided(r), {}, `${name}: ${r.why}`);
  }
  assert.deepEqual(middle, PENDING, "a rejected token approves nothing");
  assert.deepEqual([decided(good), states(f)[41]], [{ 41: "approved", 42: "approved", 43: "approved" }, "approved"], good.why);
}

// Another session's tier-1 scan replaces #41 between the screen and the answer.
const changedCandidate = F.scenario(async () => {
  const { w, token } = await screen();
  const f = F.fork(w);
  await F.begin(f, { tier1: [41], flags: ["--light"] }, { sid: F.nextSid() });
  const replaced = F.candidate(f, 41);
  return { f, replaced, r: await decide(f, token, "7", "all") };
});
async function asksAgainAfterChange() {
  const { f, replaced, r } = await changedCandidate();
  assert.equal(replaced.source, "tier-1", "the scan replaced the candidate");
  assert.deepEqual(r.all("ASK-AGAIN:").map(F.fields), [{ issue: "41" }], r.why);
  assert.deepEqual(decided(r), { 42: "approved", 43: "approved" }, r.why);
  assert.deepEqual(F.candidate(f, 41), replaced, "the changed candidate is neither approved nor declined");
}

const outdated = F.scenario(async () => {
  const f = F.fork((await screen()).w);
  f.data.issues[42].body += " Edited after the screen.";
  f.data.issues[43].state = "CLOSED";
  f.save();
  return { f, r: await F.ok(f, "present") };
});
async function presentDropsOutdated() {
  const { f, r } = await outdated();
  assert.deepEqual(r.all("STALE:").map(F.fields), [{ issue: "42", reason: "issue-changed" }, { issue: "43", reason: "issue-closed" }], r.why);
  assert.deepEqual(states(f), { 41: "pending", 44: "pending" }, "the outdated candidates are gone");
  assert.deepEqual(F.questions(r), [["4", [44]], ["7", [41]]], r.why);
}

// #51 rests on the issue alone, #52 cites a file, #53 is tier-1, #55 is of medium confidence.
const notMain = F.scenario(async () => {
  const w = F.world({ issues: { 51: S.dummy(51), 52: S.dummy(52), ...metaParent(53, 153), 55: S.dummy(55) }, head: "f".repeat(40) });
  const begun = await F.begin(w, { tier1: [53] });
  const d = F.dispatched(begun);
  const cited = { ...result.dummy(52).evidence, files: [{ path: "bin/alpha.js", line: 1 }] };
  F.writeResult(d, [result.dummy(51), result.dummy(52, { evidence: cited }), result.dummy(53), result.dummy(55, { confidence: "medium" })]);
  const shown = await F.ok(w, "ingest", ["--survey", d.survey]);
  const between = { states: states(w), source: F.candidate(w, 53).source, asked: Object.keys(F.state(w).presentations[w.sid].candidates) };
  const picked = await decide(F.fork(w), shown.kv("TOKEN"), "7", "some", "55");
  F.setHead(w, F.repo().head);
  return { begun, d, shown, between, picked, back: await F.ok(w, "present") };
});
async function notCurrentMain() {
  const { begun, d, shown, between, back } = await notMain();
  assert.match(begun.all("CHECKOUT:").join("\n"), /ok=no reason=head-mismatch/, begun.why);
  assert.equal(d.parts[0].body.current_main, false);
  assert.deepEqual(F.questions(shown), [["7", [51]], ["tier-1", [53]]], shown.why);
  assert.deepEqual([between.states[52], between.source], ["pending", "tier-1"], "#52 is kept, and #53 stays the machine's candidate");
  assert.ok(shown.stdout.includes("#52"), `the candidate that waits is still shown\n${shown.why}`);
  assert.deepEqual(F.questions(back), [["7", [51, 52]], ["tier-1", [53]]], `back on the current main it can be approved\n${back.why}`);
  const rowOf = (n) => F.shownRow(back, n, [51, 52, 53, 55]);
  for (const n of [51, 52]) assert.match(rowOf(n), /\bdeep\b/, `#${n}: present shows the level of a semantic candidate`);
  assert.doesNotMatch(rowOf(53), F.LEVEL, "present shows no level for a tier-1 candidate");
}
async function displayOnlyIsNotApprovable() {
  const { shown, between, picked } = await notMain();
  assert.equal(between.states[55], "pending");
  assert.ok(shown.stdout.includes("#55"), `a medium-confidence candidate is shown\n${shown.why}`);
  assert.deepEqual(between.asked.sort(), ["51", "53"], "the record of the screen holds only what can be approved");
  assert.deepEqual(picked.all("DECIDE-REJECTED:").map(F.fields), [{ category: "7", reason: "unknown-number" }], picked.why);
}

const control = F.scenario(async () => {
  const w = F.world({ issues: { 1: F.issue(1) } });
  const run = (args) => F.exec(w, ...buildGhSpawn(args));
  const probe = await run(["stub-probe"]);
  const [cmd, args] = buildGitSpawn(["-C", w.repoRoot, "ls-remote", "--symref", "origin", "HEAD"]);
  F.setHead(w, "a".repeat(40));
  const remote = await F.exec(w, cmd, args);
  await run(["issue", "view", "1", "--json", "title"]);
  const reads = F.calls(w).filter((c) => c.write).length;
  await run(["issue", "comment", "1", "--body", "text"]);
  await run(["api", "-X", "PATCH", `repos/${F.REPO}/issues/1`, "-f", "state=closed"]);
  await run(["api", "graphql", "-f", "query=mutation { closeIssue(input: {issueId: \"ID_1\"}) { clientMutationId } }"]);
  return { probe, remote, reads, writes: F.calls(w).filter((c) => c.write).length };
});
async function stubsComeFirst() {
  const { probe, remote } = await control();
  assert.equal(probe.stdout, "fake-gh-2708\n", `gh resolves to the stub: ${probe.stderr}`);
  assert.equal(remote.stdout, `ref: refs/heads/main\tHEAD\n${"a".repeat(40)}\tHEAD\n`, `git ls-remote resolves to the stub: ${remote.stderr}`);
}
async function writesAreRecorded() {
  const { reads, writes } = await control();
  assert.deepEqual([reads, writes], [0, 3], "a read is no write; issue comment, PATCH and a mutation are");
}

const ACTING = new Set(["begin", "ingest", "present", "decide"]);
async function everyRunKeepsTheRules() {
  F.modulePath("pipeline.js");
  await F.settled();
  const runs = F.history.filter((r) => ACTING.has(r.sub));
  assert.deepEqual([...new Set(runs.map((r) => r.sub))].sort(), [...ACTING].sort(), "every subcommand ran");
  let commands = 0;
  for (const r of runs) {
    assert.equal(r.all("ACTION=").length, 1, `exactly one ACTION= line\n${r.why}`);
    const [key, words] = {
      dispatch: ["NEXT", `pipeline.js ingest --survey ${r.kv("SURVEY")} `], ask: ["NEXT", `pipeline.js decide --token ${r.kv("TOKEN")} `], execute: ["COMMAND", "close-batch.sh "],
    }[r.kv("ACTION")] || [];
    if (!key) continue;
    commands++;
    const line = F.slash(r.kv(key) || "").toLowerCase();
    assert.ok(line.includes(words.toLowerCase()), `${key} runs ${words}\n${r.why}`);
    for (const [option, value] of [["--repo-root", r.world.repoRoot], ["--store-dir", r.world.storeDir]]) {
      assert.ok(line.includes(option) && line.includes(value.toLowerCase()), `${key} keeps ${option}\n${r.why}`);
    }
  }
  assert.ok(commands > 10, "the rule was checked on real commands");
}
async function noRunWritesToGitHub() {
  F.modulePath("pipeline.js");
  await F.settled();
  const worlds = [...new Set(F.history.map((r) => r.world))];
  const all = worlds.flatMap(F.calls);
  assert.ok(all.length > 0, "the runs did reach the fake GitHub");
  assert.deepEqual(all.filter((c) => c.write).map((c) => c.args), []);
}

module.exports = {
  screenShowsWhatIsApproved, approveAll, approveSome, declineAll, rejectsBadNumbers, rejectsOtherTokens, asksAgainAfterChange, presentDropsOutdated, notCurrentMain,
  expiredApprovalIsNotExecuted, presentResumes, leavesOtherApprovals, lightBeginResumes, displayOnlyIsNotApprovable, stubsComeFirst, writesAreRecorded, everyRunKeepsTheRules, noRunWritesToGitHub,
};

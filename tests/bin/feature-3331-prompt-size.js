"use strict";
// Tests: bin/measure-prompt-size, bin/lib/prompt-size/sizes.js, bin/lib/prompt-size/transcripts.js, bin/lib/prompt-size/tiers.js, bin/lib/prompt-size/growth.js, bin/lib/prompt-size/reinjection.js
// Tags: TL2, scope:issue-specific, measure-prompt-size, prompt-size, transcript, qcd-kpi

// TL3 gap (what this test does NOT catch):
// - a real Claude Code session writing Read, Skill, Agent, slash command or compaction records in another
//   shape than the fixtures use
// Compare one run on real transcripts by hand.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const W = require("./feature-3331-prompt-size/world");
const { ALPHA, DAY1, DAY2, kpiRow, ROW1, ROW1_OTHER_WEIGHTS, ROW2, UNMEASURED, DIFF1, growth, assertSummary } = require("./feature-3331-prompt-size/growth-rows");
const { REPO, COMMIT1, COMMIT2, COMMIT3, SINCE, UNTIL, MID, shift, read, skill, agent, command, compaction, transcripts, run, table } = W;

after(W.cleanup);

const PERIOD = ["--since", SINCE, "--until", UNTIL];
const INIT = "skills/workflow-init/SKILL.md";

// Loads of every file that was loaded at all, as { path: [reads, skill starts, agent starts] }.
function loads(files, extra = []) {
  const { rows } = table(["reads", ...PERIOD, ...extra], { base: transcripts(files) });
  return Object.fromEntries(rows.filter((r) => r.path !== "total" && r.reads + r.skill_starts + r.agent_starts > 0)
    .map((r) => [r.path, [r.reads, r.skill_starts, r.agent_starts]]));
}

function reinjection(files, extra = []) {
  const { cells } = W.output(["reinjection", ...PERIOD, ...extra], { base: transcripts(files) });
  const all = Object.fromEntries(cells.map(([key, value]) => [key, Number(value)]));
  const names = ["workflow_sessions", "compactions", "chars_p25", "chars_median", "chars_p75"];
  return names.map((name) => all[name]);
}

caseBegin("growth-from-ledger-and-git", "bin/lib/prompt-size/growth.js");
test("prints both totals, the rate and the changed files by falling weighted difference, without transcripts", () => {
  const { facts, changed } = growth(W.ledger([ROW1]));
  assertSummary(facts, COMMIT1, COMMIT2, 10400, 11700, 12.5);
  assert.deepEqual(changed, DIFF1);
});
test("takes the weights from the ledger row", () => {
  const { facts, changed } = growth(W.ledger([ROW1_OTHER_WEIGHTS]));
  assertSummary(facts, COMMIT1, COMMIT2, 5400, 7090, 31.296);
  assert.deepEqual(changed.map((r) => [r[0], r[5], r[6]]), [
    ["skills/_shared/frag.md", 2, 1400], ["rules/top.md", 50, 250], [ALPHA, 4, 120], ["agents/writer.md", 4, -80],
  ]);
});
caseEnd();

caseBegin("growth-row-selection", "bin/lib/prompt-size/growth.js");
const HISTORY = W.ledger([ROW2, UNMEASURED, kpiRow("2026-04-04T00:00:00.000Z", { kpi_id: "C-RTT" })], [ROW1]);
test("takes the newest measured C-WPS row without --measured-at", () => {
  const { facts } = growth(HISTORY);
  assert.deepEqual([facts.measured_at, facts.base, facts.commit], [DAY2, COMMIT2, COMMIT3]);
});
test("reproduces an older row with --measured-at", () => {
  const { facts, changed } = growth(HISTORY, ["--measured-at", DAY1]);
  assert.equal(facts.measured_at, DAY1);
  assertSummary(facts, COMMIT1, COMMIT2, 10400, 11700, 12.5);
  assert.deepEqual(changed, DIFF1);
});
caseEnd();

caseBegin("growth-renamed-file", "bin/lib/prompt-size/growth.js");
test("pairs a renamed file, and shows a new and a deleted one against 0 characters", () => {
  const { facts, changed } = growth(W.ledger([ROW2]));
  assertSummary(facts, COMMIT2, COMMIT3, 12510, 12891, 3.0456);
  assert.deepEqual(changed, [
    ["skills/fresh/SKILL.md", 0, 35, 35, "high", 10, 350],
    ["agents/assist.md", 90, 100, 10, "high", 10, 100],
    ["rules/ja.md", 7, 8, 1, "low", 1, 1],
    ["skills/beta/SKILL.md", 70, 0, -70, "low", 1, -70],
  ]);
});
caseEnd();

caseBegin("growth-without-a-measured-row", "bin/measure-prompt-size");
for (const [name, state, extra] of [
  ["there is no ledger", undefined, []],
  ["C-WPS has only unmeasured rows", W.ledger([UNMEASURED, { ...ROW1, kpi_id: "C-RTT" }]), []],
  ["no row has the time of --measured-at", W.ledger([ROW1]), ["--measured-at", DAY2]],
  ["the row of --measured-at is unmeasured", HISTORY, ["--measured-at", UNMEASURED.measured_at]],
]) {
  test(`exits 1 when ${name}`, () => W.assertStopped(run(["growth", ...extra], { state }), 1));
}
caseEnd();

caseBegin("reads-table", "bin/measure-prompt-size");
test("lists every prompt file with its characters, reads, skill starts and agent starts", () => {
  const base = transcripts({
    "s1.jsonl": [read("rules/top.md"), read("rules/top.md"), skill("alpha"), read(ALPHA), agent("writer"), agent("general-purpose"), skill("unknown"),
      ...W.NOT_PROMPTS.map((file) => read(file)), W.tool("Edit", { file_path: `${REPO}/rules/top.md` })],
    "s1/subagents/agent-a1.jsonl": [read("rules/top.md"), skill("alpha"), agent("writer")],
  });
  const { rows } = table(["reads", ...PERIOD, "--ref", COMMIT1], { base });
  const loaded = { "rules/top.md": [3, 0, 0], [ALPHA]: [1, 2, 0], "agents/writer.md": [0, 0, 2] };
  const want = Object.entries(W.V1).map(([file, chars]) => [file, chars, ...(loaded[file] || [0, 0, 0])]);
  const got = rows.filter((r) => r.path !== "total").map((r) => [r.path, r.chars, r.reads, r.skill_starts, r.agent_starts]);
  assert.deepEqual(got.sort(), want.sort());
});
caseEnd();

caseBegin("ref-decides-characters", "bin/lib/prompt-size/sizes.js");
for (const [name, extra, top, files] of [
  ["the first commit", ["--ref", COMMIT1], 20, 12],
  ["the second commit", ["--ref", COMMIT2], 25, 12],
  ["HEAD when --ref is left out", [], 25, 12],
]) {
  test(`takes the characters from ${name}, not from the working tree`, () => {
    const { rows } = table(["reads", ...PERIOD, ...extra], { base: transcripts({ "s1.jsonl": [read("rules/top.md")] }) });
    const byPath = new Map(rows.filter((r) => r.path !== "total").map((r) => [r.path, r]));
    assert.deepEqual([byPath.get("rules/top.md").chars, byPath.get("rules/top.md").reads, byPath.size], [top, 1, files]);
    assert.equal(byPath.has("agents/assist.md"), extra.length === 0);
  });
}
caseEnd();

caseBegin("paths-of-one-repo-file", "bin/lib/prompt-size/transcripts.js");
const backslash = (p) => p.replace(/\//g, "\\");
for (const [name, file, want, windowsOnly] of [
  ["CLAUDE.md", `${REPO}/CLAUDE.md`, "CLAUDE.md"],
  ["skills below ~/.claude", `${W.HOME}/.claude/${ALPHA}`, ALPHA],
  ["rules below ~/.claude", `${W.HOME}/.claude/rules/top.md`, "rules/top.md"],
  ["agents below ~/.claude", `${W.HOME}/.claude/agents/writer.md`, "agents/writer.md"],
  ["rules below ~/.claude, backslashes", backslash(`${W.HOME}/.claude/rules/top.md`), "rules/top.md", true],
  ["an existing linked worktree", `${W.LIVE}/rules/top.md`, "rules/top.md"],
  ["a removed linked worktree", `${W.GONE}/rules/top.md`, "rules/top.md"],
  ["a worktree below WORKTREE_BASE_DIR", `${W.OUTSIDE}/task/proj/rules/top.md`, "rules/top.md"],
  ["backslashes and a lowercase drive", backslash(`${REPO}/rules/top.md`).replace(/^[A-Z]/, (d) => d.toLowerCase()), "rules/top.md", true],
]) {
  test(`folds into the repo file: ${name}`, { skip: Boolean(windowsOnly) && !W.WIN }, () => {
    assert.deepEqual(loads({ "s1.jsonl": [read(file), read(want)] }), { [want]: [2, 0, 0] });
  });
}
test("leaves out a file of another repo", () => {
  const lines = [`${REPO}-old/rules/top.md`, `${W.OUTSIDE}/task/other/rules/top.md`].map((file) => read(file));
  assert.deepEqual(loads({ "s1.jsonl": [...lines, read("CLAUDE.md")] }), { "CLAUDE.md": [1, 0, 0] });
});
caseEnd();

caseBegin("slash-command-is-a-skill-start", "bin/lib/prompt-size/transcripts.js");
test("counts a typed command, and wf-init as workflow-init", () => {
  const lines = [command("alpha"), skill("alpha"), command("wf-init"), command("workflow-init"), skill("wf-init"), command("clear")];
  assert.deepEqual(loads({ "s1.jsonl": lines }), { [ALPHA]: [0, 2, 0], [INIT]: [0, 3, 0] });
});
test("ignores the command text inside a tool result or an answer", () => {
  const text = W.commandText("alpha");
  const lines = [W.user([{ type: "tool_result", tool_use_id: "t", content: text }]), W.assistant([{ type: "text", text }]), read("CLAUDE.md")];
  assert.deepEqual(loads({ "s1.jsonl": lines }), { "CLAUDE.md": [1, 0, 0] });
});
caseEnd();

caseBegin("reads-period-ends-are-inclusive", "bin/lib/prompt-size/transcripts.js");
test("counts records at --since and --until, and none 1 ms outside", () => {
  const inside = [SINCE, UNTIL].flatMap((at) => [read("rules/top.md", at), command("alpha", at), agent("writer", at)]);
  const outside = [shift(SINCE, -1), shift(UNTIL, 1)].flatMap((at) => [read("CLAUDE.md", at), command("beta", at), agent("helper", at)]);
  const got = loads({ "s1.jsonl": [...outside, ...inside] }, ["--ref", COMMIT1]);
  assert.deepEqual(got, { "rules/top.md": [2, 0, 0], [ALPHA]: [0, 2, 0], "agents/writer.md": [0, 0, 2] });
});
caseEnd();

caseBegin("reads-same-uuid-once", "bin/lib/prompt-size/transcripts.js");
test("counts a record copied by a resumed session once", () => {
  const copied = [read("rules/top.md"), command("alpha"), skill("alpha"), agent("writer")];
  const got = loads({ "s1.jsonl": copied, "s2.jsonl": [...copied, read("rules/top.md"), command("alpha")] });
  assert.deepEqual(got, { "rules/top.md": [2, 0, 0], [ALPHA]: [0, 3, 0], "agents/writer.md": [0, 0, 1] });
});
caseEnd();

caseBegin("reinjection-of-workflow-sessions", "bin/lib/prompt-size/reinjection.js");
test("prints the sessions, the compactions and the quartiles over all compactions", () => {
  const late = [W.boundary(), W.invoked([12, 8]), W.answer(), W.invoked([5000])];
  const side = { isSidechain: true };
  assert.deepEqual(reinjection({
    "s1.jsonl": [skill("workflow-init"), ...late, ...compaction([30]), W.boundary(MID, side), W.invoked([7000], MID, side)],
    "s2.jsonl": [command("wf-init"), W.boundary(), W.answer(), ...compaction([40]), ...compaction([60, 40])],
    "s3.jsonl": [command("workflow-init")],
    "s4.jsonl": [skill("alpha"), ...compaction([9000])],
    "s1/subagents/agent-a1.jsonl": [skill("workflow-init"), ...compaction([8000])],
  }), [3, 5, 20, 30, 40]);
});
caseEnd();

caseBegin("reinjection-period-ends-are-inclusive", "bin/lib/prompt-size/reinjection.js");
test("counts compactions at --since and --until, and none 1 ms outside", () => {
  assert.deepEqual(reinjection({ "s1.jsonl": [
    ...compaction([900], shift(SINCE, -1)), skill("workflow-init", SINCE), ...compaction([10], SINCE),
    ...compaction([30], UNTIL), ...compaction([700], shift(UNTIL, 1)),
  ] }), [1, 2, 15, 20, 25]);
});
caseEnd();

caseBegin("reinjection-same-uuid-once", "bin/lib/prompt-size/reinjection.js");
test("counts a compaction copied by a resumed session once", () => {
  const copied = [skill("workflow-init"), ...compaction([10])];
  const other = [command("workflow-init"), ...compaction([50])];
  assert.deepEqual(reinjection({ "s1.jsonl": copied, "s2.jsonl": copied, "s3.jsonl": other }), [2, 2, 20, 30, 40]);
});
caseEnd();

caseBegin("session-started-since", "bin/lib/prompt-size/reinjection.js");
test("drops a session begun 1 ms earlier from the sample and the characters, and keeps one begun at the time", () => {
  const session = (start, size) => [W.user("hi", start), skill("workflow-init", shift(MID, 1000)), ...compaction([size], shift(MID, 2000))];
  const files = { "s1.jsonl": session(shift(MID, -1), 900), "s2.jsonl": session(MID, 40) };
  assert.deepEqual(reinjection(files, ["--session-started-since", MID]), [1, 1, 40, 40, 40]);
  assert.deepEqual(reinjection(files), [2, 2, 255, 470, 685]);
});
caseEnd();

caseBegin("tier-boundary", "bin/lib/prompt-size/tiers.js");
const tiers = () => require("../../bin/lib/prompt-size/tiers");
for (const [name, always, count, tier, weight] of [
  ["always loaded, never counted", true, 0, "always", 100],
  ["always loaded and frequent", true, 500, "always", 100],
  ["exactly 20 loads a week", false, 20, "high", 10],
  ["19 loads a week", false, 19, "low", 1],
  ["no load", false, 0, "low", 1],
]) {
  test(`puts a file in its tier: ${name}`, () => {
    assert.equal(tiers().tierOf({ always, loads: count }), tier);
    assert.equal(tiers().WEIGHTS[tier], weight);
  });
}
const SCOPED = "---\npaths:\n  - \"**/*.js\"\n---\n# T\n";
for (const [name, file, text, want] of [
  ["CLAUDE.md", "CLAUDE.md", "# T\n", true],
  ["a rule without frontmatter", "rules/top.md", "# T\n", true],
  ["a rule with frontmatter but no paths", "rules/sub/a.md", "---\nname: a\n---\n# T\n", true],
  ["a rule that names paths: only in its text", "rules/a.md", "# T\n\npaths:\n  - x\n", true],
  ["a rule with paths", "rules/a.md", SCOPED, false],
  ["a skill", ALPHA, "# T\n", false],
  ["an agent", "agents/writer.md", "# T\n", false],
]) {
  test(`tells whether a file is always loaded: ${name}`, () => assert.equal(tiers().isAlwaysLoaded(file, text), want));
}
caseEnd();

caseBegin("broken-lines", "bin/lib/prompt-size/transcripts.js");
const cut = (line) => line.slice(0, -5);
test("reads skips broken JSON lines and counts the rest", () => {
  const whole = read("rules/top.md");
  const lines = [cut(read("rules/top.md")), whole, "not json", `${read("rules/top.md").slice(0, -1)},}`, "", command("alpha"), cut(command("alpha"))];
  assert.deepEqual(loads({ "s1.jsonl": lines }), { "rules/top.md": [1, 0, 0], [ALPHA]: [0, 1, 0] });
});
test("reinjection skips broken JSON lines and counts the rest", () => {
  const lines = ["{", skill("workflow-init"), cut(W.boundary()), ...compaction([10]), "not json", ...compaction([30]), cut(W.answer())];
  assert.deepEqual(reinjection({ "s1.jsonl": lines }), [1, 2, 15, 20, 25]);
});
caseEnd();

caseBegin("unreadable-transcript", "bin/lib/prompt-size/transcripts.js");
const NO_LOCK = !W.WIN && process.getuid() === 0;
for (const verb of ["reads", "reinjection"]) {
  const files = () => transcripts({ "good.jsonl": [skill("workflow-init"), ...compaction([10])], "bad.jsonl": [skill("workflow-init")] });
  test(`${verb} exits 1 when a transcript cannot be opened`, { skip: NO_LOCK }, () => {
    const base = files();
    assert.ok(W.lock(path.join(base, "C--proj", "bad.jsonl")), "the fixture is still readable");
    W.assertStopped(run([verb, ...PERIOD], { base }), 1);
  });
  // A link to nothing is listed but gone when it is opened, like a transcript deleted after the listing.
  test(`${verb} exits 1 when a listed transcript is gone`, () => {
    const base = files();
    fs.symlinkSync(W.MISSING, path.join(base, "C--proj", "gone.jsonl"), "junction");
    W.assertStopped(run([verb, ...PERIOD], { base }), 1);
  });
  test(`${verb} exits 1 when the transcript directory is missing`, () => {
    W.assertStopped(run([verb, ...PERIOD], { base: W.MISSING }), 1);
  });
}
caseEnd();

caseBegin("bad-arguments", "bin/measure-prompt-size");
const GOOD = transcripts({ "s1.jsonl": [skill("workflow-init"), ...compaction([10])] });
for (const args of [
  [], ["bogus"], ["growth", "--bogus", "1"], ["growth", ...PERIOD], ["reads", ...PERIOD, "--measured-at", DAY1],
  ["reads", "--until", UNTIL], ["reads", "--since", SINCE], ["reinjection", "--until", UNTIL], ["reinjection", "--since", SINCE],
  ["reads", "--until", UNTIL, "--since"], ["reads", ...PERIOD, "--ref", "no-such-ref"],
  ["reads", "--since", "yesterday", "--until", UNTIL], ["reads", "--since", SINCE, "--until", "03/15/2026"],
  ["reads", "--since", "2026-02-30T00:00:00Z", "--until", UNTIL], ["reinjection", "--since", SINCE, "--until", "2026-13-01T00:00:00Z"],
  ["reinjection", ...PERIOD, "--session-started-since", "2026-02-30T00:00:00Z"],
  ["growth", "--measured-at", "yesterday"], ["growth", "--measured-at", "2026-02-30T00:00:00Z"],
]) {
  test(`exits 2 for: ${args.join(" ") || "no argument"}`, () => W.assertStopped(run(args, { base: GOOD, state: HISTORY }), 2));
}
caseEnd();

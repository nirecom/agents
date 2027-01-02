"use strict";
// PR cases of ../feature-2101-worker-loop.js: matching, consumption per PR, aggregate, gh. No case markers:
// the entry wraps each exported function.

const assert = require("node:assert/strict");
const { test } = require("node:test");
const W = require("./world");

const { GH_REPO, SINCE, UNTIL, MID, PERIOD, gh, setPrs, failGh, log, sub, session, world, measure, total, pr, has, cost, shift } = W;
const DAY = 24 * 3600 * 1000;

const url = (number, repo = GH_REPO) => `https://github.com/${repo}/pull/${number}`;
const link = (l, number, repo = GH_REPO) =>
  l.push({ type: "pr-link", uuid: undefined, prNumber: number, prUrl: url(number, repo), prRepository: repo });
// spent(input, model, at): a log with one call; linked(number, input, ...): also with a pr-link.
function spent(input, model = "m-main", at = MID) {
  const l = log({ at, model });
  l.call({ input });
  return l;
}
function linked(number, input, model, at) {
  const l = spent(input, model, at);
  link(l, number);
  return l;
}
const merged = (...numbers) => numbers.map((n) => (Array.isArray(n) ? { number: n[0], mergedAt: n[1] } : { number: n, mergedAt: MID }));
// measured(prs, sessions, args): one instance in the period is always there, so that the run has a target.
function measured(prs, sessions, args) {
  setPrs(prs);
  return measure(world(...sessions, session({ subs: [sub("code-writer", spent(1))] })), args);
}
const numbers = (m) => (m.tables.prs || []).map((r) => Number(String(r.pr).replace(/\D/g, ""))).sort((a, b) => a - b);
const listCall = () => gh.calls().map((c) => c.args).filter((a) => a[0] === "pr" && a[1] === "list");

function matching() {
  test("a pr-link record matches on the repository and the number", () => {
    const other = spent(70);
    link(other, 12, "example/other");
    const m = measured(merged(11, 12), [session({ main: linked(11, 50) }), session({ main: other })]);
    assert.deepEqual(numbers(m), [11]);
    has(pr(m, 11), { weighted: cost({ input: 50 }) });
    assert.equal(Date.parse(pr(m, 11).merged_at), Date.parse(MID));
    assert.equal(m.excluded.pr_without_transcript, 1);
  });
  test("so does the PR URL in the result of a command that creates a PR, and in no other result", () => {
    const commands = ["gh pr create --title x", "node bin/create-pr", "bash skills/x/pr-create.sh", "bash skills/commit-push/run.sh"];
    const ran = (command, number, repo) => {
      const l = spent(10);
      l.bash(command, `done\n${url(number, repo)}\n`);
      return session({ main: l });
    };
    const m = measured(merged(21, 22, 23, 24, 25, 26),
      [...commands.map((c, i) => ran(c, 21 + i)), ran("gh pr view 25", 25), ran(commands[0], 26, "example/other")]);
    assert.deepEqual(numbers(m), [21, 22, 23, 24]);
    assert.equal(m.excluded.pr_without_transcript, 2);
  });
  test("a link, a creation result and usage after --until are not used", () => {
    const late = shift(UNTIL, 1000);
    const lateLink = spent(10);
    link(lateLink.jump(late), 31);
    const lateCreate = spent(10);
    lateCreate.jump(late).bash("gh pr create", url(32));
    const lateUsage = linked(33, 10);
    lateUsage.jump(late).call({ input: 5000 });
    const m = measured(merged(31, 32, 33), [session({ main: lateLink }), session({ main: lateCreate }), session({ main: lateUsage })]);
    assert.deepEqual(numbers(m), [33]);
    has(pr(m, 33), { weighted: cost({ input: 10 }) });
  });
  test("the PRs merged in the period have a row, both ends included", () => {
    const at = { 34: shift(SINCE, -1000), 35: SINCE, 36: UNTIL, 37: shift(UNTIL, 1000) };
    const m = measured(merged(...Object.entries(at).map(([n, iso]) => [Number(n), iso])), Object.keys(at).map((n) => session({ main: linked(Number(n), 10) })));
    assert.deepEqual(numbers(m), [35, 36]);
  });
}

function consumption() {
  test("a PR has the whole session: main, every subagent type, one without .meta.json, whatever --agent names", () => {
    const sessions = [session({
      main: linked(11, 1000, "m-big"),
      subs: [sub("test-writer", spent(200, "m-tw")), sub("code-writer", spent(300, "m-cw")), sub("code-writer", spent(50, "m-cw")), sub("test-reviewer", spent(4000, "m-rev")), sub(null, spent(7))],
    })];
    for (const args of [PERIOD, [...PERIOD, "--agent", "code-writer"]]) {
      const m = measured(merged(11), sessions, args);
      has(pr(m, 11), {
        session_models: "m-big", test_writer_models: "m-tw", code_writer_models: "m-cw", weighted: cost({ input: 5557 }),
        main_weighted: cost({ input: 1000 }), test_writer_weighted: cost({ input: 200 }), code_writer_weighted: cost({ input: 350 }),
      });
      assert.equal(m.excluded.pr_subagent_without_meta, 1);
    }
  });
  test("a main transcript and a subagent that ended before --since count", () => {
    const early = shift(SINCE, -10 * DAY);
    const main = linked(11, 100, "m-main", early);
    main.jump(MID).call({ input: 1 });
    const m = measured(merged(11, 12), [
      session({ main, subs: [sub("test-writer", spent(20, "m-tw", early))] }),
      session({ main: linked(12, 300, "m-main", early), subs: [sub("code-writer", spent(40, "m-cw", early))] }),
    ]);
    has(pr(m, 11), { weighted: cost({ input: 121 }), test_writer_weighted: cost({ input: 20 }) });
    has(pr(m, 12), { weighted: cost({ input: 340 }) });
  });
  test("a session is split evenly over its merged PRs, one merged before --since included without a row", () => {
    const main = linked(16, 1000);
    link(main, 17);
    link(main, 17);
    link(main, 18); // not merged
    const m = measured(merged([16, shift(SINCE, -2 * DAY)], 17), [session({ main, subs: [sub("test-writer", spent(200))] })]);
    assert.deepEqual(numbers(m), [17]);
    has(pr(m, 17), { weighted: cost({ input: 600 }), main_weighted: cost({ input: 500 }), test_writer_weighted: cost({ input: 100 }) });
  });
  test("a copied record counts once per PR, and again for another PR", () => {
    const first = log({ model: "m-main" });
    first.call({ input: 40 }); // makes the first session the one that started first
    const copied = first.call({ input: 100 });
    link(first, 41);
    const second = log({ at: shift(MID, 60000), model: "m-main" });
    second.lines.push(copied);
    second.call({ input: 60 });
    link(second, 41);
    link(second, 42);
    const m = measured(merged(41, 42), [session({ main: first }), session({ main: second })]);
    has(pr(m, 41), { weighted: cost({ input: 170 }) });
    has(pr(m, 42), { weighted: cost({ input: 80 }) });
  });
  test("the models of several sessions are listed by their consumption", () => {
    const m = measured(merged(43), [session({ main: linked(43, 10, "m-aaa") }), session({ main: linked(43, 500, "m-zzz") })]);
    const shown = pr(m, 43).session_models;
    assert.ok(shown.includes("m-zzz") && shown.indexOf("m-zzz") < shown.indexOf("m-aaa"), shown);
    has(pr(m, 43), { weighted: cost({ input: 510 }) });
  });
}

function aggregate() {
  const row = (m, models) => m.tables.prAggregate.filter((r) => r.session_models === models);
  test("the PR aggregate has one row per session model and one for all, which alone has the match rate", () => {
    const m = measured(merged(51, 52, 53, 54, 55),
      [[51, 100, "m-big"], [52, 300, "m-big"], [53, 900, "m-big"], [54, 40, "m-small"]].map((a) => session({ main: linked(...a) })));
    const [all, big, small] = ["all", "m-big", "m-small"].map((name) => {
      assert.equal(row(m, name).length, 1, name);
      return row(m, name)[0];
    });
    has(all, { prs: 5, matched: 4, match_rate: 0.8, median_weighted: cost({ input: 200 }) });
    has(big, { matched: 3, median_weighted: cost({ input: 300 }) });
    has(small, { matched: 1, median_weighted: cost({ input: 40 }) });
    for (const r of [big, small]) assert.notEqual(typeof r.match_rate, "number");
    assert.equal(m.excluded.pr_without_transcript, 1);
  });
  test("a PR whose sessions used nothing has no row and a reason of its own", () => {
    const idle = log();
    idle.user("prompt");
    link(idle, 61);
    const m = measured(merged(61, 62, 63, 64), [session({ main: idle }), session({ main: linked(62, 10) })]);
    assert.deepEqual(numbers(m), [62]);
    assert.deepEqual([m.excluded.pr_session_without_usage, m.excluded.pr_without_transcript], [1, 2]);
  });
}

function github() {
  // asked(sessions) -> the day from which merged PRs are listed.
  const asked = (sessions) => {
    measured([], sessions);
    const calls = listCall();
    assert.equal(calls.length, 1, "the merged PRs are listed once");
    return Date.parse(/merged:>=(\d{4}-\d\d-\d\d)/.exec(calls[0].join(" "))[1]);
  };
  const within = (day, iso) => {
    const start = Date.parse(iso);
    assert.ok(day <= start && day >= start - 2 * DAY, `${new Date(day).toISOString()} for ${iso}`);
  };
  test("the PR list starts at the earlier of --since and the earliest start of a matched session", () => {
    within(asked([]), SINCE);
    within(asked([session({ main: linked(11, 1) })]), SINCE);
    const early = shift(SINCE, -20 * DAY + DAY / 2);
    within(asked([session({ main: linked(11, 1) }), session({ main: linked(12, 1, "m-main", early) })]), early);
    within(asked([session({ main: spent(1, "m-main", early) })]), SINCE);
  });
  const withoutPrs = (rules) => {
    const base = world(session({ main: linked(11, 10), subs: [sub("test-writer", spent(20))] }));
    failGh(rules);
    const m = measure(base);
    assert.deepEqual([m.tables.prs, m.tables.prAggregate], [undefined, undefined]);
    has(total(m), { instances: 1, weighted: cost({ input: 20 }) });
    assert.equal(m.notes.filter((l) => /\bPR/.test(l) && /\bgh\b/.test(l)).length, 1, m.notes.join("\n"));
  };
  test("without gh the PR tables are left out with one reason, and the instances are shown", () => withoutPrs());
  test("so it is when gh names the repository and only the PR list fails", () => {
    withoutPrs([W.REPO_RULE]);
    assert.ok(listCall().length > 0, "the PR list was asked for");
  });
  test("1000 listed PRs warn that the list may be cut off, 999 do not", () => {
    const warned = (n) => {
      const m = measured(merged(...Array.from({ length: n }, (_, i) => i + 1)), [session({ main: linked(7, 10) })]);
      assert.deepEqual(numbers(m), [7]);
      return [...m.notes, m.stderr].some((l) => /\b1000\b/.test(l));
    };
    assert.deepEqual([warned(1000), warned(999)], [true, false]);
  });
}

module.exports = { matching, consumption, aggregate, github };

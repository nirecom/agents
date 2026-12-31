"use strict";
// Tests: bin/pm-dashboard, bin/lib/pm-dashboard/read.js, bin/lib/pm-dashboard/register.js
// Tags: TL2, scope:issue-specific, issue-2944, pm-dashboard, cli, gh-stub, wip-state, session-census, fail-closed
// #2944: node bin/pm-dashboard, run by a PM session: the forge (one batched read), the board (wip-state.sh check-many)
// and the live sessions decide each row; "not started" needs all three to be read and to hold nothing.
// Real child processes; gh answers from a model (tests/lib/pm-dashboard-fixture.js). The text itself: *-render.js.
// TL3 gap (what this test does NOT catch): the real GitHub API and board, a real Claude Code sessions dir, and the
//   15 s limit over slow reads (no case waits that long).
// Closest-to-action mitigation: gh reads the query it was really given, and wip-state.sh runs unmodified.
// lang-check: ignore -- the Japanese literals are the output under test.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const D = require("../lib/pm-dashboard-fixture");

after(isolate());
const { V, KIND, row, table, world, worker, readBoard, rowOf, refsIn } = D;
const JA = { CONV_LANG: "japanese" };

// shown(w, env) -> the parsed board of a run that must succeed.
function shown(w, env = JA) {
  const r = w.run([], env);
  assert.strictEqual(r.rc, 0, `${r.out}${r.err}`);
  assert.ok(r.body !== null, `the table stands between its two marker lines: ${r.out}`);
  return readBoard(r.body);
}
const statuses = (b, refs) => Object.fromEntries(refs.map((n) => [n, rowOf(b, n).status]));

caseBegin("fixture-gh", "bin/lib/pm-dashboard/read.js");
test("fixture: the stand-in gh serves the real batched issue read and the real board read", () => {
  const w = world("fixture-gh", { issues: { 5001: { title: "One" }, 5002: { state: "CLOSED" }, 5003: "error" }, wip: { 5001: "same", 5002: "other", 5003: "unknown" } });
  const env = w.env();
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
  env[pathKey] = `${D.ghBin().replace(/\\/g, "/")}${path.delimiter}${process.env[pathKey]}`;
  const wip = V.runBash("bin/github-issues/wip-state.sh", ["check-many", "--need", "9", "5001", "5002", "5003", "5004"], { cwd: D.repoDir(), env });
  assert.strictEqual(wip.out.replace(/\r/g, ""), "5001\tsame\n5002\tother\n5003\tunknown\n5004\tnone\n", wip.err);
  const saved = { ...process.env };
  try {
    Object.assign(process.env, env);
    const refs = [5001, 5002, 5003, 5004].map((number) => ({ repo: D.HOME_REPO, number }));
    const { results } = require(path.join(V.F.ROOT, "bin/lib/forge-issue-links.js")).fetchIssueStates(refs);
    assert.deepStrictEqual(Object.values(results).map((x) => x.state || x.reason), ["OPEN", "CLOSED", "gh_exec_failed", "issue_not_found"]);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});
caseEnd();

caseBegin("exit-0-output", "bin/pm-dashboard");
test("a drawn dashboard is printed between its markers after one instruction line, and that text is registered", () => {
  const w = world("exit-0", { tables: [table("T", "#5000", [row(5001)])], issues: { 5001: { title: "One" } } });
  const r = w.run();
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.display, "DISPLAY=registered", r.out);
  assert.strictEqual(r.preface.filter((l) => l.trim()).length, 1, r.out);
  assert.strictEqual(rowOf(readBoard(r.body), "#5001").title, "One");
  const { entries } = V.readRegistry(w.sid, KIND);
  assert.deepStrictEqual(entries.map((e) => [e.body.trimEnd(), e.shown_at]), [[r.body.trimEnd(), null]]);
});
caseEnd();

caseBegin("exit-1-reasons", "bin/pm-dashboard");
test("without a table to draw the CLI says why, exits 1 and registers nothing", () => {
  const broken = (tables) => ({ sequence: { updated_at: "2026-11-01T00:00:00.000Z", tables, unverified: null } });
  const cases = [
    ["no-pm-state", { pm: false }],
    ["no-sequence", {}],
    ["sequence-unreadable", broken("not a list")],
    ["sequence-unreadable", broken([{ title: "T", waves: [{ issues: [{ number: "5001" }] }] }])],
  ];
  cases.forEach(([reason, opts], i) => {
    const w = world(`exit-1-${i}`, opts);
    const r = w.run();
    assert.deepStrictEqual([r.rc, r.out.trim()], [1, `DASHBOARD=none REASON=${reason}`], `${reason}: ${r.err}`);
    assert.throws(() => V.readRegistry(w.sid, KIND), /is registered/, `${reason}: nothing is registered`);
  });
});
caseEnd();

caseBegin("exit-2-usage", "bin/pm-dashboard");
test("an argument is a usage error", () => {
  const w = world("exit-2", { tables: [table("T", "#5000", [row(5001)])], issues: { 5001: {} } });
  const r = w.run(["--session", w.sid]);
  assert.deepStrictEqual([r.rc, r.out], [2, ""], r.err);
  assert.notStrictEqual(r.err.trim(), "");
});
caseEnd();

caseBegin("status-precedence", "bin/lib/pm-dashboard/read.js");
test("an open PR comes before a session or a WIP holder, which come before nothing at all", () => {
  const pr = (number, state = "OPEN", repo = D.HOME_REPO) => ({ number, state, repo });
  const refs = [5001, 5002, 5003, 5004, 5005, 5006, 5007, 5008, 5009, 5010, 5011];
  const w = world("precedence", {
    tables: [table("T", "#5000", refs.map((n) => row(n)))],
    issues: {
      5001: {}, 5002: { prs: [pr(71)] }, 5003: { prs: [pr(72, "MERGED"), pr(73, "CLOSED")] }, 5004: {}, 5005: {}, 5006: {}, 5007: {},
      5008: { prs: [pr(74, "CLOSED"), pr(75)] }, 5009: { prs: [pr(76, "OPEN", "example/other")] }, 5010: {}, 5011: {},
    },
    wip: { 5002: "other", 5006: "same", 5007: "other", 5008: "same" },
  });
  w.attend(worker({ owns: [`${D.HOME_REPO}#5002`, `${D.HOME_REPO}#5004`] }));
  w.attend(worker({ closes: ["#5005", `${D.HOME_REPO}#5010`] }));
  w.attend(worker({ owns: [`${D.HOME_REPO}#5011`, "example/other#5001"] }), D.DEAD_PID);
  const b = shown(w);
  const running = "▶ 進行中";
  assert.deepStrictEqual(statuses(b, refs.map((n) => `#${n}`)), {
    "#5001": "未着手", "#5002": "PR #71", "#5003": "未着手", "#5004": running, "#5005": running, "#5006": running, "#5007": running,
    "#5008": "PR #75", "#5009": "PR example/other#76", "#5010": running, "#5011": "未着手",
  });
  assert.deepStrictEqual(b.below, [], "everything was read");
});
caseEnd();

// started() -> three rows: 5001 with nothing, 5002 a session works on, 5003 with an open PR and 5004 a WIP holder.
const ROWS = ["#5001", "#5002", "#5003", "#5004"];
function started(tag) {
  const w = world(tag, {
    tables: [table("T", "#5000", [row(5001), row(5002), row(5003), row(5004)])],
    issues: { 5001: { title: "One" }, 5002: {}, 5003: { prs: [{ number: 77, state: "OPEN", repo: D.HOME_REPO }] }, 5004: {} },
    wip: { 5004: "other" },
  });
  w.attend(worker({ owns: [`${D.HOME_REPO}#5002`] }));
  return w;
}
const ALL_READ = { "#5001": "未着手", "#5002": "▶ 進行中", "#5003": "PR #77", "#5004": "▶ 進行中" };
const UNREAD = {
  forge: [(w) => { w.model.issuesFail = true; }, { "#5001": "不明", "#5002": "▶ 進行中", "#5003": "不明", "#5004": "▶ 進行中" }],
  board: [(w) => { w.model.wipFail = true; }, { ...ALL_READ, "#5001": "不明", "#5004": "不明" }],
  sessions: [(w) => w.loseSessions(), { ...ALL_READ, "#5001": "不明", "#5002": "不明" }],
  "one session": [(w) => w.attend(worker({ broken: true })), { ...ALL_READ, "#5001": "不明" }],
};

caseBegin("one-source-unread", "bin/lib/pm-dashboard/read.js");
test("with the forge, the board or the sessions unread no row reads as not started, and the reason is shown", () => {
  const control = shown(started("all-read"));
  assert.deepStrictEqual([statuses(control, ROWS), control.below], [ALL_READ, []], "control: everything read");
  const reasons = {};
  for (const [source, [lose, expected]] of Object.entries(UNREAD)) {
    const w = started(`unread-${source.replace(" ", "-")}`);
    lose(w);
    const b = shown(w);
    assert.deepStrictEqual(statuses(b, ROWS), expected, source);
    reasons[source] = b.below.join("\n");
    assert.notStrictEqual(reasons[source], "", `${source}: the reason stands below the tables`);
  }
  assert.strictEqual(new Set([reasons.forge, reasons.board, reasons.sessions]).size, 3, `each source has its own reason: ${JSON.stringify(reasons)}`);
});
test("the reason is shown also when every row is in progress", () => {
  const w = world("unread-running", { tables: [table("T", "#5000", [row(5002)])], issues: { 5002: {} }, wipFail: true });
  w.attend(worker({ owns: [`${D.HOME_REPO}#5002`] }));
  const b = shown(w);
  assert.strictEqual(rowOf(b, "#5002").status, "▶ 進行中");
  assert.notDeepStrictEqual(b.below, []);
});
test("one unread issue or board entry leaves the other rows as they were read", () => {
  const w = world("unread-one", {
    tables: [table("T", "#5000", [row(5001), row(5002, 5009), row(5003)])],
    issues: { 5001: "error", 5002: {}, 5003: {}, 5009: "error" }, wip: { 5003: "unknown" },
  });
  const b = shown(w);
  assert.deepStrictEqual(statuses(b, ["#5001", "#5002", "#5003"]), { "#5001": "不明", "#5002": "未着手", "#5003": "不明" });
  assert.strictEqual(rowOf(b, "#5002").waits, "← #5009");
  assert.notDeepStrictEqual(b.below, []);
});
caseEnd();

caseBegin("batched-reads", "bin/lib/pm-dashboard/read.js");
test("rows and blockers go in one forge read, the board is read once per repository, and closed ones are taken out", () => {
  const w = world("batched", {
    tables: [table("T", "#5000", [row(5001), row(5002), row("example/other#5003", 5008)], [row(5004, 5001, 5009)]), table("U", undefined, [row("example/other#5005")])],
    issues: { 5001: {}, 5002: { state: "CLOSED" }, "example/other#5003": {}, 5004: {}, "example/other#5005": {}, 5008: { state: "CLOSED" }, 5009: {} },
    wip: { "example/other#5005": "other" },
  });
  const b = shown(w);
  assert.deepStrictEqual(b.waves.map((x) => x.rows.map((r) => [r[0], r[2], refsIn(r[4])])), [
    [["#5001", "未着手", []], ["example/other#5003", "未着手", []], ["example/other#5005", "▶ 進行中", []]],
    [["#5004", "未着手", ["#5001", "#5009"]]],
  ]);
  assert.deepStrictEqual(refsIn(b.below.join(" ")), ["#5002"]);
  const calls = w.calls();
  const forge = calls.filter((c) => c.kind === "issues");
  assert.strictEqual(forge.length, 1, JSON.stringify(calls));
  assert.deepStrictEqual(forge[0].asked.slice().sort(), ["example/demo#5001", "example/demo#5002", "example/demo#5004", "example/demo#5008", "example/demo#5009", "example/other#5003", "example/other#5005"]);
  assert.deepStrictEqual(calls.filter((c) => c.kind === "wip").map((c) => c.repo).sort(), ["example/demo", "example/other"]);
});
caseEnd();

caseBegin("not-registered", "bin/lib/pm-dashboard/register.js");
test("a registration that fails is named, and the table is printed all the same with exit 0", () => {
  const w = world("not-registered", { tables: [table("T", "#5000", [row(5001)])], issues: { 5001: { title: "One" } } });
  const r = w.run([], V.denyWrites(`verbatim-display-${KIND}`));
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.display, /^DISPLAY=not-registered REASON=\S/, r.out);
  assert.strictEqual(rowOf(readBoard(r.body), "#5001").title, "One");
  assert.throws(() => V.readRegistry(w.sid, KIND), /is registered/);
});
caseEnd();

caseBegin("redrawn", "bin/lib/pm-dashboard/register.js");
test("drawing again replaces the table the user has not seen and keeps the one already shown", () => {
  const w = world("redrawn", { tables: [table("T", "#5000", [row(5001)])], issues: { 5001: { title: "First title" } } });
  V.placeShown(w.sid, KIND, "an older table");
  const first = w.run();
  w.model.issues["example/demo#5001"].title = "Second title";
  const second = w.run();
  assert.deepStrictEqual([first.display, second.display], ["DISPLAY=registered", "DISPLAY=registered"], `${first.out}${second.err}`);
  assert.notStrictEqual(first.body, second.body);
  assert.deepStrictEqual(V.readRegistry(w.sid, KIND).entries.map((e) => [e.body.trimEnd(), Boolean(e.shown_at)]),
    [["an older table", true], [second.body.trimEnd(), false]]);
});
caseEnd();

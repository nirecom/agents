"use strict";
// Runs of tests/bin/feature-3331-qcd-kpi-c-wps.js, each made once and shared by several cases. No case markers.

const fs = require("node:fs");
const path = require("node:path");
const K = require("./kpi-world");
const { HOT, CALM, day } = require("./history");
const SET = require("../../../bin/lib/qcd-kpi/set");
const F = require("../feature-3228-qcd-kpi/fixture");
const { makeStubGh } = require("../../lib/gh-scripted-stub");
const { W, once } = K;

const ECHO_IDS = ["C-OWN", "C-PLAIN", "C-TEXT"];

// Six days of one ledger: EDGE, OVER, SHRUNK, REGROWN, EQUAL, then EQUAL again with agents/calm loaded once more.
const days = once(() => {
  const sha = K.history();
  const state = K.newState([F.ledgerRow({ kpi_id: "D-OIS", measured_at: day(-1) })]);
  const stale = Array.from({ length: 5 }, () => W.agent("calm", day(-8)));
  const rows = ["EDGE", "OVER", "SHRUNK", "REGROWN", "EQUAL"].map((commit, n) => {
    K.pushMain(sha[commit]);
    return K.measure(state, n, K.loads(n, { [HOT]: 20, [CALM]: 19 }, n === 0 ? stale : []));
  });
  rows.push(K.measure(state, 5, K.loads(5, { [HOT]: 20, [CALM]: 20 })));
  return { state, rows };
});

// Four runs over a registry of echo sources; day(-1) already has rows without `track`.
const echoes = once(() => {
  K.project();
  const rows = [
    F.row("C-OWN", { source: "own", baseline: { mode: "tracking" }, timeout_ms: 180000 }),
    F.row("C-PLAIN", { source: "plain", baseline: { mode: "tracking" } }),
    F.row("C-TEXT", { source: "text", baseline: { mode: "tracking" }, timeout_ms: 20000 }),
  ];
  const file = path.join(K.DIR, "echo-set.json");
  F.writeJson(file, F.set(5, rows));
  const state = K.newState([
    F.ledgerRow({ kpi_id: "C-OWN", definition_hash: "another meaning", value: 999, baseline: 999, measured_at: day(-1) }),
    F.ledgerRow({ kpi_id: "C-PLAIN", definition_hash: SET.definitionHash(rows[1]), value: 50, baseline: 40, measured_at: day(-1) }),
  ]);
  const registry = path.join(__dirname, "echo-registry.js");
  const run = (n, results, env = {}) => {
    K.qcdKpi(["measure", "--now", day(n), "--set", file, "--source-registry", registry], { state, env: { ECHO: JSON.stringify(results), ...env } });
    return Object.fromEntries(K.ledgerRows(state).filter((r) => r.measured_at === day(n)).map((r) => [r.kpi_id, r]));
  };
  const unmeasured = { unmeasured: "no data" };
  return {
    runs: [
      run(0, { own: { value: 70, baseline: 50 }, plain: { value: 70 }, text: { value: 9, baseline: "7" } }),
      run(1, { own: { value: 60, baseline: 55 }, plain: { value: 30 }, text: { value: 12 } }, { QCD_KPI_SOURCE_TIMEOUT_MS: "90000" }),
      run(2, { own: unmeasured, plain: unmeasured, text: unmeasured }),
      run(3, { own: { value: 80, baseline: 65 }, plain: { value: 45 }, text: { value: 8 } }),
    ],
    shown: K.qcdKpi(["show"], { state }),
  };
});

// Day 0 changes many files at once, day 3 deletes the two renamed ones, day 8 changes nothing.
const files = once(() => {
  const sha = K.history();
  const state = K.newState();
  K.pushMain(sha.FILES_NEW);
  const first = K.measure(state, 0, K.loads(0, { "skills/gone/SKILL.md": 20, "skills/old/SKILL.md": 8, "skills/new/SKILL.md": 12 }));
  K.pushMain(sha.FILES_CUT);
  return [first, K.measure(state, 3, K.loads(3, { "agents/after.md": 20 })), K.measure(state, 8, K.loads(8, {}))];
});

// Day 0 changes whether rules are always loaded, day 1 deletes two of them; `grown` is the growth output of each day.
const rules = once(() => {
  const sha = K.history();
  const state = K.newState();
  const rows = [["RULES_NEW", { "rules/same.md": 20 }], ["RULES_CUT", {}]].map(([commit, counts], n) => {
    K.pushMain(sha[commit]);
    return K.measure(state, n, K.loads(n, counts));
  });
  return { rows, grown: rows.map((row) => W.output(["growth", "--measured-at", row.measured_at], { state, cwd: K.PROJ })) };
});

// Day 0 renames two files that are loaded 20 times under their new paths, day 1 deletes them after 5 loads each.
const moved = once(() => {
  const sha = K.history();
  const state = K.newState();
  return [["MOVED_NEW", 20], ["MOVED_CUT", 5]].map(([commit, times], n) => {
    K.pushMain(sha[commit]);
    return K.measure(state, n, K.loads(n, { "skills/now/SKILL.md": times, "rules/now.md": times }));
  });
});

// One measured day, four failures in a row, then a measured day.
const failures = once(() => {
  const sha = K.history();
  const state = K.newState();
  K.pushMain(sha.SHRUNK);
  const broken = ["not json", W.read("CLAUDE.md", day(0)).slice(0, -5), ""];
  const before = K.measure(state, 0, K.loads(0, { [HOT]: 20 }, broken));
  const fetch = K.withoutOrigin(() => K.measure(state, 1, K.loads(1, {})));

  const base = K.loads(2, {});
  const project = path.join(base, fs.readdirSync(base)[0]);
  fs.symlinkSync(W.MISSING, path.join(project, "gone.jsonl"), "junction");
  fs.copyFileSync(path.join(project, "s1.jsonl"), path.join(project, "locked.jsonl"));
  const unreadable = W.lock(path.join(project, "locked.jsonl")) ? 2 : 1;
  const transcripts = K.measure(state, 2, base);
  const directory = K.measure(state, 3, W.MISSING);

  const log = path.join(K.DIR, "opened.json");
  const many = W.transcripts(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s${i}.jsonl`, [W.answer(day(3))]])));
  const late = K.measure(state, 4, many, { preload: ["-r", path.join(__dirname, "clock-jump.js")], env: { CLOCK_JUMP_LOG: log } });

  K.pushMain(sha.HOT_DELETED);
  const resumed = K.measure(state, 5, K.loads(5, {}));
  return { before, fetch, transcripts, unreadable, directory, late, opened: JSON.parse(fs.readFileSync(log, "utf8")).length, resumed };
});

// The day before the merge of C-WPS and the day of the merge.
const start = once(() => {
  const sha = K.history();
  const state = K.newState();
  return ["BEFORE_START", "START"].map((commit, n) => {
    K.pushMain(sha[commit]);
    return K.measure(state, n, K.loads(n, { [HOT]: 20 }));
  });
});

// The size stays over the WARN line from day 0 on: the rows of day 0, 3, 6 and 7, and `show` after the last two.
const lasting = once(() => {
  const sha = K.history();
  const state = K.newState();
  K.pushMain(sha.OVER);
  const [row0, row3, row6] = [0, 3, 6].map((n) => K.measure(state, n, K.loads(n, { [HOT]: 20, [CALM]: 19 })));
  const shown6 = K.qcdKpi(["show", "--id", "C-WPS"], { state });
  const row7 = K.measure(state, 7, K.loads(7, { [HOT]: 20, [CALM]: 19 }));
  return { rows: [row0, row3, row6, row7], shown6, shown7: K.qcdKpi(["show", "--id", "C-WPS"], { state }) };
});

// The command cron jobs runs: no --set and no --source-registry. Every other KPI of the newest set was just measured, so only
// C-WPS is due and no source that needs GitHub runs.
const cronJob = once(() => {
  const sha = K.history();
  const newest = SET.shippedSets().pop();
  const others = newest.kpis.filter((k) => k.id !== "C-WPS");
  const state = K.newState(others.map((k) => F.ledgerRow({ kpi_id: k.id, cadence: k.cadence, measured_at: day(0) })));
  const gh = makeStubGh(path.join(K.DIR, "gh"), { fallback: { stderr: "fixture gh failure", exit: 1 } });
  K.pushMain(sha.EDGE);
  K.qcdKpi(["measure", "--now", day(0)], { state, base: K.loads(0, { [HOT]: 20, [CALM]: 19 }), env: gh.env });
  return { newest, added: K.ledgerRows(state).slice(others.length), ghCalls: gh.calls() };
});

module.exports = { ECHO_IDS, days, echoes, files, rules, moved, failures, start, lasting, cronJob };

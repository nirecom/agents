"use strict";
// Tests: bin/lib/qcd-kpi/cli.js, bin/lib/qcd-kpi/set.js, bin/lib/qcd-kpi/sources/prompt-size.js, bin/lib/qcd-kpi/sources/registry.js
// Tags: TL2, scope:issue-specific, qcd-kpi, c-wps, prompt-size, ledger, baseline, boundary
// C-WPS: the weighted prompt size of origin/main, judged by its growth over a base commit that moves only when the size falls.

// TL3 gap (what this test does NOT catch):
// - the size and the run time on the real origin/main and a real week of transcripts
// The first scheduled measurement after the merge shows both.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { caseBegin, caseEnd } = require("../lib/harness");
const K = require("./feature-3331-qcd-kpi-c-wps/kpi-world");
const { HOT, CALM, day } = require("./feature-3331-qcd-kpi-c-wps/history");
const { ECHO_IDS, days, echoes, files, rules, moved, failures, start, lasting, cronJob } = require("./feature-3331-qcd-kpi-c-wps/scenarios");
const SET = require("../../bin/lib/qcd-kpi/set");
const F = require("./feature-3228-qcd-kpi/fixture");
const { W } = K;

after(W.cleanup);

// want: commit, base, next (commit names), value, baseline.
function assertMeasured(row, want) {
  const sha = K.history();
  assert.equal(row.status, "measured", row.reason);
  const name = (id) => Object.keys(sha).find((k) => sha[k] === id) || id;
  assert.deepEqual([row.track.commit, row.track.compared_base, row.track.next_base].map(name), [want.commit, want.base, want.next]);
  assert.deepEqual([row.value, row.baseline], [want.value, want.baseline]);
  const { growth } = row.components;
  assert.ok(typeof growth === "number" && Math.abs(growth - 100 * (want.value - want.baseline) / want.baseline) < 0.0005, `growth: ${growth}`);
}
function assertUnmeasured(row, reason, baseline) {
  assert.deepEqual([row.status, row.value, row.baseline], ["unmeasured", null, baseline], row.reason);
  assert.match(row.reason, reason);
}
const OWNER = "pm-q3ivka33t2";
const lines = (row) => [row.warn.breached, row.hard.breached];
// The WARN line in percent; the commit EDGE grows by exactly this much.
const warnAt = () => K.introduced().row.warn[0].value;

caseBegin("set-keeps-every-row-and-adds-c-wps", "bin/lib/qcd-kpi/set.js");
test("the set that brings C-WPS holds every row of the set before it, then C-WPS with the last priority", () => {
  const { set, previous, row, file } = K.introduced();
  assert.deepEqual(set.kpis, [...previous.kpis, row]);
  assert.equal(row.priority, Math.max(...previous.kpis.map((k) => k.priority)) + 1);
  assert.deepEqual([JSON.parse(fs.readFileSync(file, "utf8")).version, SET.validateSet(SET.loadSet(file)).errors], [set.version, []]);
  assert.deepEqual(SET.validateIdStability(SET.shippedSets()).errors, []);
});
test("the PM that watches C-WPS owns its set row, its ledger row and its line of `show`", () => {
  const [, , , last] = lasting().rows;
  assert.deepEqual([K.introduced().row.owner_pm, last.owner_pm], [OWNER, OWNER]);
  assert.match(lasting().shown7, new RegExp(`^C-WPS .* owner=${OWNER}$`, "m"));
});
test("C-WPS is a daily 7-day KPI that warns on its growth and has no HARD line", () => {
  const { row } = K.introduced();
  assert.deepEqual([row.good, row.window, row.cadence, row.baseline, row.hard, row.timeout_ms], ["down", { days: 7 }, "daily", { mode: "tracking" }, [], 180000]);
  assert.deepEqual(row.warn.map((t) => [t.kind, t.on]), [["abs", "growth"]]);
  assert.ok(warnAt() >= 2.5 && Number.isInteger(warnAt() * 2), `WARN line: ${warnAt()}`);
  const numbers = JSON.stringify(row.formula).match(/\d+/g) || [];
  assert.deepEqual(["100", "20", "10", "1"].filter((n) => !numbers.includes(n)), [], "missing from the formula");
});
caseEnd();

caseBegin("source-is-registered", "bin/lib/qcd-kpi/sources/registry.js");
test("the source of C-WPS is a registry entry with a measure function", () => {
  const registry = require("../../bin/lib/qcd-kpi/sources/registry");
  assert.equal(typeof (registry[K.introduced().row.source] || {}).measure, "function");
});
caseEnd();

caseBegin("timeout-ms-is-a-positive-integer", "bin/lib/qcd-kpi/set.js");
const timed = (timeout_ms) => F.row("C-ANY", { timeout_ms });
for (const [value, ok] of [[1, true], [180000, true], [0, false], [-1, false], [1.5, false], ["1000", false], [null, false]]) {
  test(`${ok ? "accepts" : "rejects"} timeout_ms ${JSON.stringify(value)}`, () => {
    assert.equal(SET.validateSet(F.set(5, [timed(value)])).ok, ok);
  });
}
test("timeout_ms is no part of the meaning of a KPI", () => {
  assert.deepEqual([timed(1000), timed(2000)].map(SET.definitionHash), [F.row("C-ANY"), F.row("C-ANY")].map(SET.definitionHash));
});
caseEnd();

const field = (get) => echoes().runs.map((run) => ECHO_IDS.map((id) => get(run[id])));

caseBegin("baseline-of-the-source-or-of-the-ledger", "bin/lib/qcd-kpi/cli.js");
test("a numeric baseline of the source is taken; without one the tracking baseline stays as it was", () => {
  assert.deepEqual(field((r) => r.baseline), [[50, 40, 9], [55, 30, 9], [55, 30, 9], [65, 30, 8]]);
});
test("a source is given the newest measured row of the same meaning, across an unmeasured day", () => {
  const prev = field((r) => r.components.prev);
  assert.deepEqual([prev[0], prev[1], prev[3]], [["none", 50, "none"], [70, 70, 9], [60, 30, 12]]);
});
test("reads and shows ledger rows without track", () => {
  for (const id of ECHO_IDS) assert.match(echoes().shown, new RegExp(`^${id} .*measured_at=${day(3)}`, "m"));
  assert.match(echoes().shown, /^corrupt lines: 0$/m);
});
caseEnd();

caseBegin("time-limit-of-a-source", "bin/lib/qcd-kpi/cli.js");
test("takes QCD_KPI_SOURCE_TIMEOUT_MS, else timeout_ms of the row, else 60 seconds", () => {
  const left = field((r) => r.components.left);
  for (const [run, limits] of [[0, [180000, 60000, 20000]], [1, [90000, 90000, 90000]]]) {
    limits.forEach((limit, i) => assert.ok(left[run][i] <= limit && left[run][i] > limit - 15000, `run ${run}: ${left[run]}, want ${limits}`));
  }
});
caseEnd();

caseBegin("base-of-the-first-measurement", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("starts from the merge commit that brought C-WPS to the first-parent history, not from the branch or a later set", () => {
  const value = 100000 + 1000 * warnAt();
  assertMeasured(days().rows[0], { commit: "EDGE", base: "START", next: "START", value, baseline: 100000 });
});
test("records the weights, the threshold and the tier of every prompt file", () => {
  const { weights, threshold, tiers } = days().rows[0].track;
  assert.deepEqual([weights, threshold], [{ always: 100, high: 10, low: 1 }, 20]);
  assert.deepEqual(tiers, { "CLAUDE.md": "always", [HOT]: "high", [CALM]: "low" });
});
caseEnd();

caseBegin("base-moves-only-on-a-fall", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("stays on a day of growth", () => {
  assertMeasured(days().rows[1], { commit: "OVER", base: "START", next: "START", value: 100001 + 1000 * warnAt(), baseline: 100000 });
});
test("moves to the current commit on a day of a fall", () => {
  assertMeasured(days().rows[2], { commit: "SHRUNK", base: "START", next: "SHRUNK", value: 98000, baseline: 100000 });
});
test("is compared the day after, and stays on growth", () => {
  assertMeasured(days().rows[3], { commit: "REGROWN", base: "SHRUNK", next: "SHRUNK", value: 98100, baseline: 98000 });
});
test("stays on a day of the same size", () => {
  assertMeasured(days().rows[4], { commit: "EQUAL", base: "SHRUNK", next: "SHRUNK", value: 98000, baseline: 98000 });
});
caseEnd();

caseBegin("growth-command-reproduces-a-moved-base", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("measure-prompt-size growth --measured-at shows the totals of the day the base moved", () => {
  const { state } = days();
  const { facts } = W.output(["growth", "--measured-at", day(2)], { state, cwd: K.PROJ });
  const sha = K.history();
  assert.deepEqual([facts.base, facts.commit, Number(facts.base_total), Number(facts.commit_total)], [sha.START, sha.SHRUNK, 100000, 98000]);
  assert.equal(Number(facts.growth_percent), -2);
});
caseEnd();

caseBegin("warn-line-is-strict", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("growth of exactly the WARN line does not warn", () => assert.deepEqual(lines(days().rows[0]), [false, false]));
test("growth of 0.001 point more warns, and nothing reaches HARD", () => assert.deepEqual(lines(days().rows[1]), [true, false]));
caseEnd();

caseBegin("a-warn-of-seven-days-shows-as-hard", "bin/lib/qcd-kpi/cli.js");
test("a size that stays over the WARN line is a WARN for seven days and a HARD from the day after, though no HARD line is broken", () => {
  const { rows, shown6, shown7 } = lasting();
  assert.deepEqual(rows.map((r) => [...lines(r), r.warn.promoted, r.warn.since]), [false, false, false, true].map((promoted) => [true, false, promoted, day(0)]));
  assert.match(shown6, /^C-WPS v9 WARN value=/m);
  assert.match(shown7, new RegExp(`^C-WPS v9 HARD \\(WARN since ${day(0).slice(0, 10)}\\) value=`, "m"));
});
caseEnd();

caseBegin("the-cron-job-command-measures-c-wps", "bin/lib/qcd-kpi/cli.js");
test("measure without --set takes C-WPS from the newest shipped set and its source from the registry", () => {
  const { newest, added, ghCalls } = cronJob();
  assert.deepEqual(added.map((r) => [r.kpi_id, r.kpi_set_version, r.measured_at]), [["C-WPS", newest.version, day(0)]]);
  assertMeasured(added[0], { commit: "EDGE", base: "START", next: "START", value: 100000 + 1000 * warnAt(), baseline: 100000 });
  assert.deepEqual(ghCalls, []);
});
caseEnd();

caseBegin("tier-change-alone-is-no-growth", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("the same content weighs more once a file is loaded 20 times, but does not grow", () => {
  const row = days().rows[5];
  assertMeasured(row, { commit: "EQUAL", base: "SHRUNK", next: "SHRUNK", value: 107000, baseline: 107000 });
  assert.deepEqual([row.track.tiers[CALM], row.track.base_tiers, ...lines(row)], ["high", {}, false, false]);
});
caseEnd();

caseBegin("tier-of-a-changed-file", "bin/lib/qcd-kpi/sources/prompt-size.js");
const STAYING = {
  "CLAUDE.md": "always", "rules/opens.md": "always", "rules/closes.md": "high", "skills/fresh/SKILL.md": "high",
  "skills/new/SKILL.md": "high", "agents/after.md": "low",
};
test("each commit's own content decides what is always loaded; a deleted file is judged by its base content and this week", () => {
  const row = files()[0];
  assert.deepEqual(row.track.tiers, { ...STAYING, "rules/gone.md": "always", "skills/gone/SKILL.md": "high", "agents/gone.md": "low" });
  // Base 100*(100+40+30) + 10*(70+50) + 60 + 80 + 20, now 100*(100+50) + 10*(45+35+70) + 80.
  assertMeasured(row, { commit: "FILES_NEW", base: "FILES_OLD", next: "FILES_NEW", value: 16580, baseline: 18360 });
});
test("a deleted file keeps the tier of the previous row, and a file is still new after four days", () => {
  const row = files()[1];
  assert.deepEqual(row.track.tiers, STAYING);
  assertMeasured(row, { commit: "FILES_CUT", base: "FILES_NEW", next: "FILES_CUT", value: 15800, baseline: 16580 });
});
test("a new file and a no longer always loaded one fall to low once a week has passed", () => {
  const row = files()[2];
  assert.deepEqual([row.track.tiers["rules/closes.md"], row.track.tiers["skills/fresh/SKILL.md"]], ["low", "low"]);
  assertMeasured(row, { commit: "FILES_CUT", base: "FILES_CUT", next: "FILES_CUT", value: 15080, baseline: 15080 });
});
test("a file deleted after its rename keeps the tier the previous row holds under the new path, while the base has the old one", () => {
  const [before, after] = moved();
  assert.deepEqual([before.track.tiers["skills/now/SKILL.md"], before.track.base_tiers], ["high", { "rules/now.md": "high" }]);
  // Base 100*100 + 10*(70+400); now 100*(160+400) + 10*70, then 100*160.
  assertMeasured(before, { commit: "MOVED_NEW", base: "MOVED_OLD", next: "MOVED_OLD", value: 56700, baseline: 14700 });
  assert.deepEqual(after.track.tiers, { "CLAUDE.md": "always", "skills/was/SKILL.md": "high", "rules/was.md": "high" });
  assertMeasured(after, { commit: "MOVED_CUT", base: "MOVED_OLD", next: "MOVED_OLD", value: 16000, baseline: 14700 });
});
caseEnd();

caseBegin("becoming-or-ceasing-to-be-always-loaded-is-growth", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("a rule of the same size grows when it loses `paths:`, renamed or not, and falls when it gains `paths:` or leaves rules/", () => {
  const [row] = rules().rows;
  assert.deepEqual(row.track.base_tiers, {
    "rules/same.md": "high", "rules/moved.md": "low", "rules/adds.md": "always", "skills/_shared/out.md": "always",
  });
  // Base 100*(100+50+80) + 10*60 + 400, now 100*(100+60+400) + 10*(50+80).
  assertMeasured(row, { commit: "RULES_NEW", base: "RULES_OLD", next: "RULES_OLD", value: 57300, baseline: 24000 });
});
test("a deleted rule that was always loaded only after the base keeps its base tier", () => {
  const row = rules().rows[1];
  assert.deepEqual([row.track.tiers["rules/same.md"], row.track.tiers["rules/moves.md"]], ["high", "low"]);
  assertMeasured(row, { commit: "RULES_CUT", base: "RULES_OLD", next: "RULES_CUT", value: 11300, baseline: 24000 });
});
test("measure-prompt-size growth reproduces both rows and lists the files whose size did not change", () => {
  const { rows, grown } = rules();
  grown.forEach(({ facts }, i) => assert.deepEqual(
    [facts.base_total, facts.commit_total, facts.growth_percent],
    [String(rows[i].baseline), String(rows[i].value), rows[i].components.growth.toFixed(2)]));
  const adds = ["rules/adds.md", "50", "50", "0", "always->high", "100->10", "-4500"];
  const out = ["skills/_shared/out.md", "80", "80", "0", "always->high", "100->10", "-7200"];
  assert.deepEqual(grown.map(({ cells }) => cells.slice(1)), [
    [
      ["rules/moved.md", "400", "400", "0", "low->always", "1->100", "39600"],
      ["rules/same.md", "60", "60", "0", "high->always", "10->100", "5400"], adds, out,
    ],
    [["rules/moves.md", "400", "0", "-400", "low", "1", "-400"], ["rules/same.md", "60", "0", "-60", "high", "10", "-600"], adds, out],
  ]);
});
caseEnd();

caseBegin("broken-transcript-line-is-skipped","bin/lib/qcd-kpi/sources/prompt-size.js");
test("measures with broken JSON lines in a transcript", () => {
  assertMeasured(failures().before, { commit: "SHRUNK", base: "START", next: "SHRUNK", value: 98000, baseline: 100000 });
});
caseEnd();

caseBegin("fetch-failure-is-unmeasured", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("a failed fetch is unmeasured with its reason, and the baseline is carried", () => {
  assertUnmeasured(failures().fetch, /fetch/i, 100000);
});
caseEnd();

caseBegin("unreadable-transcript-is-unmeasured", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("transcripts that cannot be read are unmeasured, with their number in the reason", () => {
  const { transcripts, unreadable } = failures();
  assertUnmeasured(transcripts, /transcript/i, 100000);
  assert.match(transcripts.reason, new RegExp(`(?<![\\w.-])${unreadable}(?![\\w-])`));
});
test("a missing transcript directory is unmeasured, not a week without loads", () => {
  assertUnmeasured(failures().directory, /transcript/i, 100000);
});
caseEnd();

caseBegin("deadline-inside-the-scan-is-unmeasured", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("stops reading transcripts once the deadline has passed", () => {
  assertUnmeasured(failures().late, /time|deadline/i, 100000);
  assert.ok(failures().opened >= 1 && failures().opened < 30, `${failures().opened} of 30 transcripts were opened`);
});
caseEnd();

caseBegin("unmeasured-days-keep-the-base", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("the next measured day takes the base and the tier of a deleted file from before the failures", () => {
  const { resumed } = failures();
  assertMeasured(resumed, { commit: "HOT_DELETED", base: "SHRUNK", next: "HOT_DELETED", value: 89000, baseline: 98000 });
  assert.equal(resumed.track.tiers[HOT], "high");
});
caseEnd();

caseBegin("before-c-wps-is-on-main", "bin/lib/qcd-kpi/sources/prompt-size.js");
test("is unmeasured and makes no base, though HEAD and another file of origin/main name C-WPS", () => {
  const [row] = start();
  assertUnmeasured(row, /C-WPS.*origin\/main|origin\/main.*C-WPS/, null);
  assert.equal((row.track || {}).next_base, undefined);
});
test("starts from the merge commit on the first measurement after it", () => {
  assertMeasured(start()[1], { commit: "START", base: "START", next: "START", value: 100000, baseline: 100000 });
});
caseEnd();

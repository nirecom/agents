"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: the count (T-C1..5, T-C9), max (T-C6) and unknown (T-C7)
// cases of takeCensus. No case markers: the dispatcher wraps each call.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function countCases(ctx) {
  const { C, useSessions, live, count, ENV_ROOT, setMaxEnv } = ctx;

  return {
    counts() {
      test("T-C1 two live workflow sessions and one live PM, max=7 -> qcdMaxFixerSessions=4", () => {
        useSessions([...live("wf", 2), ["pm", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(2, 1, 4));
      });
      test("T-C1 four live PMs alone weigh 0.25 each -> qcdMaxFixerSessions=6", () => {
        useSessions(live("pm", 4));
        assert.deepStrictEqual(C.takeCensus(), count(0, 4, 6));
      });
      test("T-C2 an entry whose pid has exited is not counted", () => {
        useSessions([["wf", true], ["wf", false], ["pm", false]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
      test("T-C3 an archived PM is not a PM; a session that is both PM and workflow counts as PM only", () => {
        useSessions([["archived", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
        useSessions([["pm", true]]);
        const r = C.takeCensus();
        assert.strictEqual(r.pm, 1, JSON.stringify(r));
        assert.strictEqual(r.workflow, 0, JSON.stringify(r));
      });
      test("T-C4 a finished workflow is not counted; no state takes a slot as unstated; a corrupt state counts as workflow", () => {
        useSessions([["done", true], ["wf", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
        useSessions([["none", true], ["done", true], ["wf", true]]);
        assert.deepStrictEqual(C.takeCensus(), { ...count(1, 0, 5), unstated: 1 });
        useSessions([["corrupt", true], ["wf", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(2, 0, 5));
      });
      test("#2581 a session between release parts is still counted; a merged one without parts is not", () => {
        useSessions([["merged", true], ["split", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6));
      });
      test("T-C9 a paused and a WORKFLOW_OFF workflow session are still counted", () => {
        useSessions([["paused", true], ["off", true]]);
        assert.deepStrictEqual(C.takeCensus(), count(2, 0, 5));
      });
      test("T-C5 qcdMaxFixerSessions floors at 0 (eight live workflow sessions)", () => {
        useSessions(live("wf", 8));
        assert.deepStrictEqual(C.takeCensus(), count(8, 0, 0));
      });
    },

    max() {
      test("T-C6 MAX_SESSIONS_PER_HOST abc, 0, unset or no .env at all -> the default 7", () => {
        useSessions(live("wf", 1));
        for (const text of ["MAX_SESSIONS_PER_HOST=abc\n", "MAX_SESSIONS_PER_HOST=0\n", "OTHER_KEY=1\n", null]) {
          if (text === null) fs.rmSync(path.join(ENV_ROOT, ".env"), { force: true }); else setMaxEnv(text);
          assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6), `.env ${JSON.stringify(text)}`);
        }
      });
      test("T-C6 counterpart: a positive integer MAX_SESSIONS_PER_HOST in AGENTS_MAIN_ROOT/.env is the max", () => {
        useSessions(live("wf", 1));
        setMaxEnv("MAX_SESSIONS_PER_HOST=10\n");
        assert.deepStrictEqual(C.takeCensus(), { qcdMaxFixerSessions: 9, max: 10, workflow: 1, pm: 0, reserved: 0 });
      });
      test("T-C6 counterpart: MAX_SESSIONS_PER_HOST in process.env is ignored; the AGENTS_MAIN_ROOT/.env value is used", () => {
        useSessions(live("wf", 1));
        setMaxEnv("MAX_SESSIONS_PER_HOST=4\n");
        process.env.MAX_SESSIONS_PER_HOST = "9";
        assert.deepStrictEqual(C.takeCensus(), { qcdMaxFixerSessions: 3, max: 4, workflow: 1, pm: 0, reserved: 0 });
        setMaxEnv("OTHER_KEY=1\n");
        assert.deepStrictEqual(C.takeCensus(), count(1, 0, 6), "an env value with no .env value must not replace the default 7");
      });
    },

    unknown() {
      test("T-C7 no sessions dir -> {unknown: true, max: 7}", () => {
        useSessions(null);
        assert.deepStrictEqual(C.takeCensus(), { unknown: true, max: 7 });
      });
      test("T-C7 an empty sessions dir -> {unknown: true, max: 7}, not a count of 0", () => {
        useSessions([]);
        assert.deepStrictEqual(C.takeCensus(), { unknown: true, max: 7 });
      });
      test("T-C7 counterpart: a sessions dir whose entries all have exited pids -> a count of 0, not unknown", () => {
        useSessions([["wf", false], ["pm", false]]);
        assert.deepStrictEqual(C.takeCensus(), count(0, 0, 7));
      });
      test("T-C7 budgetMs 0 -> {unknown: true, max: 7}", () => {
        useSessions(live("wf", 2));
        assert.deepStrictEqual(C.takeCensus({ budgetMs: 0 }), { unknown: true, max: 7 });
      });
      test("T-C7 the deadline passing in the middle of the scan -> {unknown: true, max: 7}", () => {
        useSessions(live("wf", 3));
        let t = 0;
        const now = () => { const v = t; t += 10; return v; };
        assert.deepStrictEqual(C.takeCensus({ now, budgetMs: 15 }), { unknown: true, max: 7 });
      });
      test("T-C7 counterpart: CENSUS_BUDGET_MS is 500", () => {
        assert.strictEqual(C.CENSUS_BUDGET_MS, 500);
      });
    },
  };
};

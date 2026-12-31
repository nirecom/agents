"use strict";
// Fragment of tests/hooks/feature-3228-session-census.js: how often the injections take the census (T-C8) and what a
// periodic reinject shows (T-C18). No case markers: the dispatcher wraps each call.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function injectCases(ctx) {
  const { Q, P, TMP, useSessions, live, nextDir, listings, rec, writeReservations } = ctx;
  const I = P.load("hooks/lib/pm-instructions/inject.js");
  // agentsState(rows?) -> points AGENTS_STATE_DIR at a fresh dir, with rows as its QCD-KPI ledger.
  function agentsState(rows) {
    const stateDir = nextDir("agents-state");
    fs.mkdirSync(path.join(stateDir, "logs"), { recursive: true });
    if (rows) fs.writeFileSync(path.join(stateDir, "logs", "qcd-kpi-ledger.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    process.env.AGENTS_STATE_DIR = stateDir;
  }
  const softRow = (i, owner) => ({ kpi_id: `S${i}`, priority: i + 1, status: "measured", cadence: "daily", measured_at: new Date().toISOString(), value: 42, unit: "ms", baseline: 10, owner_pm: owner, hard: { breached: false, terms: [] }, soft: { breached: true, terms: ["value>20"] } });
  // livePml2(sid, id, name, issue) -> seeds a PML2 of o/census and lists it beside one live workflow session.
  function livePml2(sid, id, name, issue) {
    P.seedPm(sid, Object.assign(P.pm({ id, name, issues: [issue] }), { pml2: { repos: [{ repo: "o/census", at: "2026-11-01T00:00:00.000Z" }], all: null } }), { wfInit: "complete" });
    const dir = useSessions(live("wf", 1));
    fs.writeFileSync(path.join(dir, "sessions", "pm.json"), JSON.stringify({ sessionId: sid, name: "pm", updatedAt: Date.now(), pid: process.pid }));
  }
  // renders(n, opts) -> how many times the sessions dir was listed over n renderQcdKpiBlock calls with opts.
  function renders(n, opts) {
    agentsState();
    return listings(() => { for (let i = 0; i < n; i++) Q.renderQcdKpiBlock(new Date(), opts()); });
  }

  return {
    oncePerAssembly() {
      test("T-C8 one censusHolder over three pml2 renders -> the census runs once, and the header shows it", () => {
        useSessions(live("wf", 1));
        const holder = {};
        assert.strictEqual(renders(3, () => ({ level: "pml2", censusHolder: holder })), 1);
        const out = String(Q.renderQcdKpiBlock(new Date(), { level: "pml2", censusHolder: holder }));
        assert.strictEqual(out.split("\n")[0], "[qcd-kpi qcd_max_fixer_sessions=6 max=7 workflow=1 pm=0]", out);
      });
      test("T-C8 two pml2 renders without a holder -> the census runs twice", () => {
        useSessions(live("wf", 1));
        assert.strictEqual(renders(2, () => ({ level: "pml2" })), 2);
      });
      test("T-C8 other levels never take the census, holder or not", () => {
        useSessions(live("wf", 1));
        for (const level of [undefined, "pml1", "pm"]) {
          const holder = {};
          assert.strictEqual(renders(2, () => ({ level, censusHolder: holder })), 0, `level=${level}`);
        }
      });
    },

    // The real PML2 injection path (session-start / post-compact): preparePmInjection builds the PM face (pmFace), which
    // renders the QCD-KPI block in its full and minimal forms, and renderWithin(budget) renders a third, budget-sized one
    // when the full block does not fit. All of them are one assembly, so the sessions dir is listed once.
    oncePerPmFace() {
      test("T-C8 one PML2 PM face (full, minimal and budget forms) lists the sessions dir exactly once", () => {
        const sid = P.uuid(0x32282f01);
        livePml2(sid, "pm-facepml201", "PM-census-face", 7301);
        // Broken SOFT lines make the full block larger than the minimal one, so a tight budget takes the budget form.
        agentsState(Array.from({ length: 8 }, (_, i) => softRow(i, "pm-facepml201")));
        let wide;
        let tight;
        const listed = listings(() => {
          const face = I.preparePmInjection(sid, { issues: [], cwd: TMP });
          assert.ok(face && typeof face.renderWithin === "function", `not a PM face: ${JSON.stringify(face)}`);
          wide = String(face.renderWithin(8192));
          tight = String(face.renderWithin(face.minimalBytes + 40));
        });
        assert.strictEqual(listed, 1, `sessions dir listed ${listed} times over one PM face`);
        const header = "[qcd-kpi qcd_max_fixer_sessions=5 max=7 workflow=1 pm=1]";
        assert.ok(wide.split("\n").includes(header), wide);
        assert.ok(tight.split("\n").includes(header), tight);
      });
    },

    // The periodic reinject (conv-lang-reinject.js) calls getPmInstructionsInjection(sid, {issues: []}) on every round; each
    // call is its own assembly, so a reservation made between two rounds must show in the second round's header.
    periodicReinject() {
      test("T-C18 two periodic reinjects with a reservation made between them -> the second header carries reserved=1", () => {
        const sid = P.uuid(0x32282f02);
        livePml2(sid, "pm-reinjpml21", "PM-census-reinject", 7302);
        agentsState([softRow(0, "pm-reinjpml21")]);
        const headerOf = (text) => String(text).split("\n").find((l) => l.startsWith("[qcd-kpi ")) || `no header in: ${text}`;
        const first = I.getPmInstructionsInjection(sid, { issues: [] });
        assert.strictEqual(headerOf(first), "[qcd-kpi qcd_max_fixer_sessions=5 max=7 workflow=1 pm=1]", "first round");
        writeReservations([rec("o/census#7303")]);
        const second = I.getPmInstructionsInjection(sid, { issues: [] });
        assert.strictEqual(headerOf(second), "[qcd-kpi qcd_max_fixer_sessions=4 max=7 workflow=1 pm=1 reserved=1]", "second round");
      });
    },
  };
};

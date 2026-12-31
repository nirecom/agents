"use strict";
// Data of tests/hooks/feature-3056-pm-level-routes.js (#3056 p3 Step 7). No case markers.
// One row per route of the p3 scope comment (issuecomment-7588060668) plus the additions (a)(b)(c) and one row per
// NAMES entry no route row covers. A row: {id, routes: [ROUTES value], sites: {file: count of ROUTES refs of the
// row's routes in that file}, names: [NAMES entry], triage, expect, compacts, afterCompact?, drive(api, timing) -> result, check?}.
// expect: full-duties | full-duties-drain | pml1-now | none | workflow | fallback (compactExpect: for "compaction"). compacts: the runner fires PostCompact after drive
// for timing "compaction" (rows whose role survives compaction); other rows run once, timing n/a.
// afterCompact: an expect key; adds timing "compaction-after-route": the route's first delivery is drained and held to
// expect, then PostCompact fires and its outputs are held to afterCompact.
// result: {sid, level, first, firstFrom?: "drain", slots?}; first is the route's own output (writer context or hook
// ctx); slots are the outputs of slots 1..N run on the same event input (S2), absent on the drain-only rows 3/9/12/13/(a).
const assert = require("node:assert");

// ss(api, sid, source) -> {first, slots} of one SessionStart event: the body hook and slots 1..N on the same input.
const ss = (api, sid, source) => ({ first: api.sessionStart(sid, source), slots: api.slots(api.ssIn(sid, source)) });
// ups(api, sid, name, args, opts) -> {first, slots} of the UPS that types /<name> <args>: the slots run on the state
// before and after the writer (api.around asserts they print the same bytes).
const ups = (api, sid, name, args, opts) => { const r = api.around(api.upsIn(sid, name, args), () => api.writer(sid, name, args, opts).context || ""); return { first: r.value, slots: r.slots }; };

const PML1_NOW = "PML2 duties no longer apply: you are PML1 now (level=pml1); follow only the PM session duties.";
const X_REC = { repos: [{ repo: "o/x", at: "2026-11-01T00:00:01.000Z" }], all: null };
const Y_REC = { repos: [{ repo: "o/y", at: "2026-11-01T00:00:01.000Z" }], all: null };

// samePmMoved(api, old, nu) — the PM record now lives on nu (same id) and old names nu as its successor.
function samePmMoved(api, old, nu) {
  const pm = api.readPm(nu) || {};
  assert.strictEqual(pm.id, old.id, `the new sid holds PM ${old.id}: ${JSON.stringify(pm).slice(0, 300)}`);
  assert.strictEqual((api.readPm(old.sid) || {}).successor_session_id, nu, "the old sid names the new one as successor");
}

const ROWS = [
  { id: "1 SessionStart startup", routes: [], sites: {}, names: [], triage: "OPTIONAL", expect: "full-duties", compacts: true,
    drive: (api) => { const p = api.pm({ ledger: true }); return Object.assign({ sid: p.sid, level: "pml1" }, ss(api, p.sid, "startup")); } },
  { id: "2 SessionStart compact / PostCompact", routes: [], sites: {}, names: [], triage: "OPTIONAL", expect: "full-duties", compacts: true,
    drive: (api) => { const p = api.pm({ ledger: true }); return Object.assign({ sid: p.sid, level: "pml1" }, ss(api, p.sid, "compact")); } },
  { id: "3 once after compaction", routes: [], sites: {}, names: [], triage: "OPTIONAL", expect: "full-duties", compacts: false,
    drive: (api) => {
      const p = api.pm({ ledger: true });
      api.reinject(p.sid);
      api.postCompact(p.sid);
      return { sid: p.sid, level: "pml1", first: api.reinject(p.sid) };
    } },
  { id: "4 /pm-init", routes: ["init"], sites: { "writer.js": 1 }, names: ["pm-init"], triage: "MUST", expect: "full-duties", compacts: true,
    drive: (api) => {
      api.ledger(true);
      const sid = api.fresh();
      return Object.assign({ sid, level: "pml1" }, ups(api, sid, "pm-init", `PM-rt${api.n} #${9700 + api.n} route table`));
    } },
  { id: "5 /resume-session --from (PML2, inbox)", routes: ["inherit-from"], sites: { "inherit.js": 1 }, names: ["resume-session"], triage: "MUST", expect: "full-duties", compacts: true,
    drive: (api) => {
      const old = api.pm({ ledger: true, pml2: X_REC, notices: 2 });
      const nu = api.fresh();
      return Object.assign({ sid: nu, level: "pml2", old }, ups(api, nu, "resume-session", `--from ${old.sid}`));
    },
    check: (api, res) => {
      samePmMoved(api, res.old, res.sid);
      assert.ok(res.routeFirst.includes("o/x"), `the inherit output states the resolved PML2 repo o/x: ${res.routeFirst.slice(0, 400)}`);
      for (const r of ["o/r0", "o/r1"]) assert.ok(res.routeFirst.includes(r), `the inherit output reports the carried-over notice for ${r} in the same turn`);
    } },
  // No slot prints for a typed /pm-promote (detail row 6, user decision): part 0 here, parts 1..n from the drain.
  { id: "6 /pm-promote pml1 -> pml2", routes: ["promote-pml2"], sites: { "promote.js": 1 }, names: ["pm-promote"], triage: "MUST", expect: "full-duties-drain", compactExpect: "full-duties", compacts: true,
    drive: (api) => { const p = api.pm({ ledger: true }); return Object.assign({ sid: p.sid, level: "pml2" }, ups(api, p.sid, "pm-promote", "--repo x")); },
    check: (api, res) => api.inProcess(() => {
      const face = api.delivery().prepare(res.sid, { route: "promote-pml2", timing: "session-start", cwd: api.home });
      const ss = api.inject().preparePmInjection(res.sid, { timing: "session-start", cwd: api.home });
      assert.strictEqual(face && face.kind, "pm", `delivery.prepare gives the PM face: ${JSON.stringify(face).slice(0, 200)}`);
      assert.strictEqual(face.face.minimalBytes, ss.minimalBytes, "known edge (a): the promote face and the SessionStart face share minimalBytes");
    }) },
  { id: "7 /pm-promote on a PML2", routes: ["promote-on-pml2"], sites: { "promote.js": 1 }, names: [], triage: "NA", expect: "none", compacts: false,
    drive: (api) => { const p = api.pm({ pml2: Y_REC }); return Object.assign({ sid: p.sid, level: "pml2" }, ups(api, p.sid, "pm-promote", "--repo x")); } },
  { id: "8 /pm-demote", routes: ["demote"], sites: { "promote.js": 1 }, names: ["pm-demote"], triage: "NA", expect: "pml1-now", compacts: false, afterCompact: "pml1-full-duties",
    drive: (api) => { const p = api.pm({ pml2: X_REC }); return Object.assign({ sid: p.sid, level: "pml1" }, ups(api, p.sid, "pm-demote", "--repo x")); } },
  { id: "9 PM losing PML2 to another promote", routes: ["promote-loser"], sites: { "promote.js": 2 }, names: [], triage: "MUST", expect: "pml1-now", compacts: false, afterCompact: "pml1-full-duties",
    drive: (api) => {
      const b = api.pm({ pml2: X_REC });
      api.reinject(b.sid);
      const a = api.pm({});
      api.writer(a.sid, "pm-promote", "--repo x");
      assert.strictEqual(api.levelOf(b.id), "pml1", "fixture: the promote drops the loser to PML1");
      return { sid: b.sid, level: "pml1", first: api.reinject(b.sid) };
    } },
  { id: "10a /pm-add", routes: ["add"], sites: { "writer.js": 1 }, names: ["pm-add"], triage: "NA", expect: "none", compacts: false,
    drive: (api) => {
      const p = api.pm({ issues: [9500 + api.n * 2] });
      return Object.assign({ sid: p.sid, level: "pml1" }, ups(api, p.sid, "pm-add", `#${9501 + api.n * 2} route table`));
    } },
  { id: "10b /pm-remove", routes: ["remove"], sites: { "writer.js": 1 }, names: ["pm-remove"], triage: "NA", expect: "none", compacts: false,
    drive: (api) => {
      const p = api.pm({ issues: [9500 + api.n * 2, 9501 + api.n * 2] });
      return Object.assign({ sid: p.sid, level: "pml1" }, ups(api, p.sid, "pm-remove", `#${9501 + api.n * 2} route table`));
    } },
  { id: "11 /clear in a PM session", routes: ["inherit-clear"], sites: { "inherit.js": 1 }, names: [], triage: "MUST", expect: "full-duties", compacts: true,
    drive: (api) => {
      const old = api.pm({ ledger: true });
      const nu = api.fresh();
      api.transcript(nu, old.sid);
      api.sessionStart(nu, "clear");
      const r = api.around(api.input(nu, "UserPromptSubmit", { prompt: "hello" }), () => api.prompt(nu, "hello"));
      return { sid: nu, level: "pml1", first: r.value, slots: r.slots, old };
    },
    check: (api, res) => samePmMoved(api, res.old, res.sid) },
  { id: "12 workflow session once after compaction", routes: [], sites: {}, names: [], triage: "MUST", expect: "workflow", compacts: false,
    drive: (api) => {
      const p = api.pm({ issues: [9600 + api.n] });
      const wf = api.workflowSession([9600 + api.n]);
      const pre = api.sessionStartFollowup(wf, "startup");
      assert.ok(pre.includes("[pm-instructions role=workflow"), `fixture: the follow-up SessionStart hook resolves the workflow role: ${pre.slice(0, 300)}`);
      api.reinject(wf);
      api.postCompact(wf);
      return { sid: wf, level: null, first: api.reinject(wf), pm: p };
    },
    check: (api, res) => assert.ok(res.first.includes(res.pm.name), `the once payload names the PM of the closes issue: ${res.first.slice(0, 300)}`) },
  { id: "13 QCD-KPI HARD broken mid-session", routes: [], sites: {}, names: [], triage: "Accepted", expect: "none", compacts: false,
    drive: (api) => {
      const p = api.pm({});
      api.reinject(p.sid);
      api.ledger(true);
      return { sid: p.sid, level: "pml1", first: api.reinject(p.sid) };
    },
    check: (api, res) => assert.ok(!/\[qcd-kpi[ \]]/.test(res.all), "no QCD-KPI block before the next trigger") },
  { id: "14 PML2 session-start steps are mechanized", routes: [], sites: {}, names: [], triage: "MUST", expect: "full-duties", compacts: false,
    drive: (api) => { const p = api.pm({ ledger: true, pml2: X_REC }); return Object.assign({ sid: p.sid, level: "pml2" }, ss(api, p.sid, "startup")); },
    check: (api, res) => {
      // The hook resolves the session's PML2 repo list; the delta may still ask for the per-repo check (--repo) before acting.
      for (const l of api.delta()) assert.ok(!/bin\/pm-state pml2(?! --repo )/.test(l), `the delta still asks the model to list its PML2 repos with pm-state pml2: ${l}`);
      const facts = res.first.split("\n").filter((l) => l.includes("o/x") && !api.ssotLines().has(l));
      assert.ok(facts.length > 0, `the PM block states the resolved PML2 repos (a facts line naming o/x): ${res.first.slice(0, 600)}`);
    } },
  { id: "15 duties cannot be assembled", routes: [], sites: {}, names: [], triage: "MUST", expect: "fallback", compacts: false,
    drive: (api) => {
      api.brokenMd();
      const sid = api.fresh();
      return Object.assign({ sid, level: "pml1" }, ups(api, sid, "pm-init", `PM-rt${api.n} #${9800 + api.n} broken md`));
    } },
  { id: "15b duties cannot be assembled at SessionStart", routes: [], sites: {}, names: [], triage: "MUST", expect: "fallback", compacts: false,
    drive: (api) => {
      const p = api.pm({});
      api.brokenMd();
      return Object.assign({ sid: p.sid, level: "pml1" }, ss(api, p.sid, "startup"));
    } },
  { id: "(a) runFrom after a model-run /resume-session", routes: [], sites: {}, names: [], triage: "MUST", expect: "full-duties", compacts: false,
    drive: (api) => {
      const old = api.pm({ ledger: true });
      const nu = api.handedTo(old);
      const view = api.runFrom(nu, old.sid);
      assert.ok(view && view.pm_destinations, `the runFrom view carries pm_destinations (Step 4): ${JSON.stringify(view).slice(0, 300)}`);
      return { sid: nu, level: "pml1", first: "", firstFrom: "drain", old };
    } },
  { id: "(c) PML2 with QCD-KPI ledger", routes: [], sites: {}, names: [], triage: "MUST", expect: "full-duties", compacts: true,
    drive: (api) => { const p = api.pm({ ledger: true, pml2: X_REC, notices: 3, issues: [9901, 9902, 9903, 9904, 9905, 9906, 9907, 9908].map((n) => n + api.n * 10) }); return Object.assign({ sid: p.sid, level: "pml2" }, ss(api, p.sid, "startup")); } },
  { id: "(c) PML2 without QCD-KPI ledger", routes: [], sites: {}, names: [], triage: "MUST", expect: "full-duties", compacts: true,
    drive: (api) => { const p = api.pm({ ledger: false, pml2: X_REC }); return Object.assign({ sid: p.sid, level: "pml2" }, ss(api, p.sid, "startup")); } },
  { id: "/pm-rename", routes: [], sites: {}, names: ["pm-rename"], triage: "NA", expect: "none", compacts: false,
    drive: (api) => { const p = api.pm({}); return Object.assign({ sid: p.sid, level: "pml1" }, ups(api, p.sid, "pm-rename", `PM-ren${api.n}`)); } },
  { id: "/wf-init, /workflow-init", routes: [], sites: {}, names: ["wf-init", "workflow-init"], triage: "NA", expect: "none", compacts: false,
    drive: (api) => {
      const sid = api.fresh();
      const a = ups(api, sid, "wf-init", "", { raw: true });
      const b = ups(api, sid, "workflow-init", "", { raw: true });
      return { sid, level: null, first: `${a.first}\n${b.first}`, slots: a.slots.concat(b.slots) };
    } },
];

module.exports = { ROWS, PML1_NOW };

"use strict";
// Drive API and expectations of tests/hooks/feature-3056-pm-level-routes.js (#3056 p3 Step 7, S2). No case markers.
// make(ctx) with ctx {TMP, TRANS, HOME, CFG} -> {makeApi, EXPECT}. makeApi() runs inside F.world (its pins in process.env).
// S2: an event that delivers the duties is the body hook (part 0) plus slots 1..N (hooks/pm-duties-slot.js <k>) run with the
// same input; N is the number of slots settings.json registers under SessionStart.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { contextOf } = require("../../lib/hook-context");
const F =require("../feature-3056-pm-level/fixture.js");
const B = require("../feature-3056-pm-level/budget-world.js");
const O = require("../feature-3228-qcd-kpi/omitted-line.js");
const { PML1_NOW } =require("../feature-3056-pm-level/route-table.js");
const { ON, expectHere, isDOis } = require("../feature-3228-qcd-kpi/expected-seed.js");

const { P } = F;
const ROOT = P.ROOT;
const { MD_ENV, SSOT_MD } = B.W8;
const PM_BODY = B.sectionLines("PM session", "Session start");
const DELTA = B.sectionLines("PML2 delta", "Session start");
// 6 HARD + 10 SOFT rows: over the 2048-byte block, while the omitted line still leaves room for some SOFT details.
const LEDGER = B.bigLedgerSpec().slice(0, 16);
const HARD_IDS = LEDGER.filter((r) => r[1] === "HARD").map((r) => r[0]);
// shownIds(text) -> the sorted ids the QCD-KPI detail lines and the omitted line of text carry.
const shownIds = (text) => O.detailsOf(text).concat((O.omittedOf(text) || { items: [] }).items).map((x) => x.id).sort();
const HEADER_RE = /^\[pm-instructions role=pm level=pml[12] timing=[\w-]+\]$/m;
const CUT = "the PM block above was cut";
const PART_HEAD_RE = /^\[PM duties part (\d+)\/(\d+) set=([0-9a-f]{12})\]/;
const PARTS_NOTICE_RE = /parts 1\.\.(\d+) \(set=([0-9a-f]{12})\)/;
const load = (rel) => require(path.join(ROOT, rel));
const SLOT = path.join(ROOT, "hooks", "pm-duties-slot.js");

// withEnv(vars, fn) -> fn() with vars in process.env (null removes), restored after.
function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] === null) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
// inOrder(text, lines, label) -> every line is in text, each after the previous one.
function inOrder(text, lines, label) {
  let at = -1;
  for (const l of lines) { const i = text.indexOf(l, at + 1); assert.ok(i > at, `${label} line missing or out of order: ${l.slice(0, 120)}`); at = i; }
}
// slotN() -> the k arguments registered for pm-duties-slot.js under SessionStart; throws while there are none.
function slotN() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
  const ks = [];
  for (const g of (cfg.hooks && cfg.hooks.SessionStart) || []) for (const h of g.hooks || []) { const m = /pm-duties-slot\.js["']?\s+(\d+)/.exec(String(h.command || "")); if (m) ks.push(m[1]); }
  if (!ks.length || !fs.existsSync(SLOT)) throw new Error("pm-duties-slot.js is not implemented or not registered under SessionStart in settings.json");
  return ks.length;
}

function make(ctx) {
  const { TMP, TRANS, HOME, CFG } = ctx;
  expectHere(HOME);
  let worldN = 0;
  function makeApi() {
    const n = ++worldN;
    const agentsState = path.join(TMP, `agents-state-${n}`);
    fs.mkdirSync(path.join(agentsState, "logs"), { recursive: true });
    const ledgerFile = path.join(agentsState, "logs", "qcd-kpi-ledger.jsonl");
    // A fresh spike result with no spikes, so no #3328 S11 `spike(stale)` line joins the counted QCD-KPI lines.
    fs.writeFileSync(path.join(agentsState, "logs", "qcd-kpi-spike.json"), JSON.stringify({ computed_at: new Date().toISOString(), day: null, spikes: [], data_short: 0 }));
    const api = { n, home: F.W.home, md: SSOT_MD, hasLedger: false, pmN: 0 };
    const vars = () => ({ ...ON, HOME, USERPROFILE: HOME, [MD_ENV]: api.md, AGENTS_STATE_DIR: agentsState, CONV_LANG: "english", QCD_MAX_SESSIONS: null });
    api.inProcess = (fn) => withEnv(vars(), fn);
    api.ledger = (on) => {
      api.hasLedger = Boolean(on);
      if (on) fs.writeFileSync(ledgerFile, B.ledgerRows(LEDGER).map((r) => JSON.stringify(r)).join("\n") + "\n");
      else fs.rmSync(ledgerFile, { force: true });
    };
    api.brokenMd = () => { api.md = path.join(TMP, `no-such-duties-${n}.md`); };
    // transcript(sid, clearFrom?) — a 5000-byte transcript; clearFrom adds the real-machine derived-from row (via "clear").
    api.transcript = (sid, clearFrom) => {
      const rows = [{ type: "summary", summary: "route table fixture" }];
      if (clearFrom) rows.push({ type: "derived-from", v: 1, sessionId: sid, sessions: [{ type: "claude_code_session", id: clearFrom, via: "clear" }] });
      fs.writeFileSync(path.join(TRANS, `${sid}.jsonl`), rows.map((x) => JSON.stringify(x)).join("\n") + "\n" + JSON.stringify({ type: "pad", pad: "x".repeat(5000) }) + "\n");
    };
    api.fresh = () => { const sid = F.W.nextSid(); api.transcript(sid); return sid; };
    api.pm = (o) => {
      if (o.ledger !== undefined) api.ledger(o.ledger);
      const p = F.seed(`PM-route${n}-${++api.pmN}`, o.pml2, o.issues ? { issues: o.issues } : undefined);
      if (o.notices) F.patchPm(p.sid, { pml2_notices: B.notices(o.notices) });
      api.transcript(p.sid);
      return p;
    };
    api.writer = (sid, name, args, opts) => {
      const r = api.inProcess(() => F.run(sid, name, args));
      if (!(opts && opts.raw)) F.ok(r);
      return Object.assign({ context: "" }, r);
    };
    api.env = (extra) => {
      const e = Object.assign({}, process.env, { CLAUDE_TRANSCRIPT_BASE_DIR: TRANS, HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: CFG, CLAUDE_PROJECT_DIR: F.W.home }, extra || {});
      for (const [k, v] of Object.entries(vars())) { if (v === null) delete e[k]; else e[k] = v; }
      delete e.CLAUDE_CODE_SESSION_ID;
      return Object.assign(e, extra || {});
    };
    api.input = (sid, event, over) => Object.assign({ session_id: sid, hook_event_name: event, cwd: F.W.home, transcript_path: path.join(TRANS, `${sid}.jsonl`) },
      event === "PostToolUse" ? { tool_name: "Bash", tool_input: { command: "true" } } : {}, over || {});
    // spawn(file, args, input) -> {code, out, err, ctx} of one real hook process.
    api.spawn = (file, args, input) => {
      const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", file), ...args], { cwd: F.W.home, env: api.env(), input: JSON.stringify(input), encoding: "utf8", timeout: 90000 });
      return { code: r.status, out: String(r.stdout || ""), err: String(r.stderr || ""), ctx: contextOf(file, input.hook_event_name, r.stdout) };
    };
    api.hook = (sid, file, event, over) => {
      const r = api.spawn(file, [], api.input(sid, event, over));
      assert.strictEqual(r.code, 0, `${file} ${event} exit=${r.code}: ${r.err.slice(0, 400)}`);
      return r.ctx;
    };
    api.sessionStart = (sid, source) => api.hook(sid, "session-start.js", "SessionStart", { source });
    api.sessionStartFollowup = (sid, source) => api.hook(sid, "session-start-followup.js", "SessionStart", { source });
    api.postCompact = (sid) => api.hook(sid, "post-compact.js", "PostCompact");
    api.reinject = (sid) => api.hook(sid, "conv-lang-reinject.js", "PostToolUse");
    api.prompt = (sid, text) => api.hook(sid, "user-prompt-submit-issue-title.js", "UserPromptSubmit", { prompt: text });
    // ssIn / upsIn -> the hook input of SessionStart(source) / of the UPS that carries the typed command (or raw text).
    api.ssIn = (sid, source) => api.input(sid, "SessionStart", { source });
    api.upsIn = (sid, name, args) => api.input(sid, "UserPromptSubmit", { prompt: args === undefined ? name : P.wrapped(name, args) });
    // slots(input) -> the additionalContext of slots 1..N for one event, in k order (every one must exit 0).
    api.slots = (input) => Array.from({ length: slotN() }, (_, i) => {
      const r = api.spawn("pm-duties-slot.js", [String(i + 1)], input);
      assert.strictEqual(r.code, 0, `slot ${i + 1} exit=${r.code}: ${r.err.slice(0, 300)}`);
      assert.ok(B.bytes(r.out) <= B.LIMIT, `slot ${i + 1} output of ${B.bytes(r.out)} bytes > ${B.LIMIT}`);
      return r.ctx;
    });
    // around(input, write) -> {slots, value}: the slots run on the state before write() and after it; the two runs must
    // print the same bytes (S2: the gate uses only facts the event's write does not change). The <sid>.control files the
    // first run wrote (marks, clear-epoch records) are put back, so the second run sees the same slot records.
    api.around = (input, write) => {
      const ctl = path.join(process.env.WORKFLOW_STATE_DIR, `${input.session_id}.control`);
      const snap = () => (fs.existsSync(ctl) ? new Map(fs.readdirSync(ctl, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => [e.name, fs.readFileSync(path.join(ctl, e.name))])) : new Map());
      const saved = snap();
      const before = api.slots(input);
      for (const f of snap().keys()) if (!saved.has(f)) fs.rmSync(path.join(ctl, f), { force: true });
      for (const [f, b] of saved) fs.writeFileSync(path.join(ctl, f), b);
      const value = write();
      const after = api.slots(input);
      assert.deepStrictEqual(after, before, "the slot output changed with the event's own write (state before vs after)");
      return { slots: after, value };
    };
    // drain(sid) -> the reinject outputs until two runs in a row emit nothing (at most 10 runs).
    api.drain = (sid) => {
      const out = [];
      let empty = 0;
      for (let i = 0; i < 10 && empty < 2; i++) { const c = api.reinject(sid); if (c) { out.push(c); empty = 0; } else empty += 1; }
      return out;
    };
    api.workflowSession = (issues) => {
      const sid = F.W.nextSid();
      P.seedState(sid, { wfInit: "complete" });
      const f = load("hooks/lib/plans-artifact-registry.js").getPlansArtifactPath(sid, "intent");
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, `# Intent\n\n## Issues\n\n${issues.map((i) => `- #${i}: fixture issue`).join("\n")}\n\n## Background\n\nfixture\n`);
      api.transcript(sid);
      return sid;
    };
    // handedTo(old) -> a new sid seeded as the current generation of old's PM, before any delivery or transfer.
    api.handedTo = (old) => {
      const sid = F.W.nextSid();
      const pm = F.pmOf(old.sid);
      P.seedPm(sid, P.pm({ id: old.id, name: old.name, issues: (pm.issues || []).map((i) => i.number), current_since: F.T(100), upstream_session_id: old.sid }));
      const st = P.raw(sid);
      Object.assign(st, { previous_session_ids: [old.sid], upstream_session_id: old.sid });
      P.writeRaw(sid, st);
      F.patchPm(old.sid, { successor_session_id: sid });
      api.transcript(sid);
      return sid;
    };
    api.runFrom = (nu, oldSid) => {
      const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "resume-session-detect"), "--from", oldSid], { cwd: F.W.home, env: api.env({ CLAUDE_CODE_SESSION_ID: nu }), encoding: "utf8", timeout: 60000 });
      try { return JSON.parse(String(r.stdout).trim().split(/\r?\n/).pop()); } catch (_) { return { stdout: r.stdout, stderr: String(r.stderr).slice(0, 300) }; }
    };
    api.levelOf = (id) => F.levelOf(id);
    api.readPm = (sid) => P.readPm(sid);
    api.delivery = () => load("hooks/lib/pm-instructions/delivery.js");
    api.inject = () => load("hooks/lib/pm-instructions/inject.js");
    api.delta = () => DELTA;
    api.ssotLines = () => new Set(B.W8.contractText().split(/\r?\n/).map((l) => l.trimEnd()));
    return api;
  }

  // qcdExpect(api) -> {full, hard, ids}: the QCD-KPI body lines in full, the HARD lines of the minimal form and every
  // broken id; null when the row has no ledger (the no-ledger line instead). The minimal form names each other row in
  // its omitted line (#3331). The D-OIS line (#3383) is in neither list: dOisAfterHeader checks it.
  function qcdExpect(api) {
    if (!api.hasLedger) return null;
    const body = (s) => String(s || "").split("\n").slice(1).filter((l) => l.trim() && !isDOis(l));
    return api.inProcess(() => withEnv({ AGENTS_MAIN_ROOT: CFG }, () => {
      const q = load("hooks/lib/qcd-kpi/inject.js");
      const full = body(q.renderQcdKpiBlock(new Date()));
      const min = body(q.renderQcdKpiBlock(new Date(), { maxBytes: 0, keepHard: true }));
      const hard = min.filter((l) => !l.startsWith("omitted:"));
      assert.ok(full.length > min.length && hard.length === HARD_IDS.length, `QCD-KPI fixture: full ${full.length} / minimal ${min.length} / hard ${hard.length}`);
      const ids = LEDGER.map((r) => r[0]);
      assert.deepStrictEqual(shownIds(min.join("\n")), ids, "the minimal form shows or names every broken row");
      return { full, hard, ids };
    }));
  }
  // dOisAfterHeader(text) — every PM, whatever its level, ledger and route, reads the D-OIS line right after the header.
  function dOisAfterHeader(text) {
    const lines = text.split("\n");
    const next = lines[lines.findIndex((l) => /^\[qcd-kpi[ \]]/.test(l)) + 1];
    assert.ok(isDOis(next), `minimal form: the line after the QCD-KPI header is not the D-OIS line: ${next}`);
  }
  const outputs = (res) => [res.first].concat(res.slots || [], res.rest || []);
  const sizes = (res) => { for (const o of outputs(res)) assert.ok(B.bytes(o) <= B.LIMIT, `an output of ${B.bytes(o)} bytes > ${B.LIMIT}`); };
  const noPm = (res) => assert.ok(!res.all.includes("[pm-instructions role=pm"), `a PM duties block on a route that delivers none: ${res.all.slice(0, 300)}`);
  const silentSlots = (res) => { if (res.slots) assert.deepStrictEqual(res.slots.filter(Boolean), [], "a slot printed parts on a route that delivers no duties in this event"); };
  // sameEvent(res) — (iv) part 0 announces n and set; exactly slots 1..n print, each part k carries that set.
  function sameEvent(res) {
    const m = res.first.match(PARTS_NOTICE_RE);
    assert.ok(m, `part 0 has no parts notice (parts 1..n (set=<set>)): ${res.first.slice(-300)}`);
    const printed = res.slots.map((c, i) => [i + 1, c]).filter(([, c]) => c);
    assert.deepStrictEqual(printed.map(([k]) => k), Array.from({ length: Number(m[1]) }, (_, i) => i + 1), "slots 1..n print, the rest stay silent");
    for (const [k, c] of printed) { const h = c.split("\n")[0].match(PART_HEAD_RE); assert.ok(h && Number(h[1]) === k && h[3] === m[2], `slot ${k} head vs set=${m[2]}: ${c.split("\n")[0]}`); }
  }
  const EXPECT = {
    "full-duties": (res, api) => {
      sizes(res);
      assert.ok(res.first, "the first output is empty");
      if (res.slots) sameEvent(res);
      inOrder(res.all, PM_BODY, "PM body");
      if (res.level === "pml2") inOrder(res.all, DELTA, "PML2 delta");
      assert.ok(/\[qcd-kpi[ \]]/.test(res.all), "no QCD-KPI block");
      assert.ok(!res.all.includes(CUT), "the pointer replaced the rest (the rest was not queued)");
      const q = qcdExpect(api);
      if (q) inOrder(res.all, q.full, "QCD-KPI (HARD and SOFT rows)");
      else assert.ok(/no QCD-KPI ledger/.test(res.all), "no-ledger row: the QCD-KPI no-ledger line is missing");
      // (ii) The minimal form is in the first output on every route, the drained first chunk of runFrom included.
      assert.match(res.first, HEADER_RE, "the first output has no PM header (minimal form)");
      if (res.level === "pml2") for (const l of DELTA) assert.ok(res.first.includes(l), `minimal form: the first output lacks a delta line: ${l.slice(0, 100)}`);
      assert.ok(/\[qcd-kpi[ \]]/.test(res.first), "minimal form: the first output lacks the QCD-KPI header");
      dOisAfterHeader(res.first);
      if (q) {
        for (const l of q.hard) assert.ok(res.first.includes(l), `minimal form: the first output lacks the HARD line ${l.slice(0, 100)}`);
        assert.deepStrictEqual(shownIds(res.first), q.ids, "minimal form: a broken row is neither shown nor in the first output's omitted line");
      } else assert.ok(/no QCD-KPI ledger/.test(res.first), "minimal form: the first output lacks the no-ledger line");
    },
    // full-duties-drain: an event no slot prints for (row 6) — every slot silent, part 0 announces n and set, and the
    // drain delivers parts 1..n of that set once each, in order; together they hold the full duties.
    "full-duties-drain": (res, api) => {
      silentSlots(res);
      const m = res.first.match(PARTS_NOTICE_RE);
      assert.ok(m, `part 0 has no parts notice (parts 1..n (set=<set>)): ${res.first.slice(-300)}`);
      const heads = res.rest.flatMap((c) => c.split("\n").map((l) => l.match(PART_HEAD_RE)).filter(Boolean)).map((h) => [Number(h[1]), Number(h[2]), h[3]]);
      assert.deepStrictEqual(heads, Array.from({ length: Number(m[1]) }, (_, i) => [i + 1, Number(m[1]), m[2]]), "the drain delivers parts 1..n of part 0's set once each, in order");
      EXPECT["full-duties"](Object.assign({}, res, { slots: undefined }), api);
    },
    "pml1-now": (res) => {
      sizes(res);
      silentSlots(res);
      assert.ok(res.all.includes(PML1_NOW), `no PML1_NOW: ${res.all.slice(0, 300)}`);
      assert.ok(!res.all.includes("level=pml2"), "a PML2 block next to PML1_NOW");
    },
    "pml1-full-duties": (res, api) => {
      assert.strictEqual(res.level, "pml1", "pml1-full-duties applies to a PML1 row only");
      EXPECT["full-duties"](res, api);
      assert.ok(!res.all.includes("level=pml2"), `a PML2 block after compaction on a PML1: ${res.all.slice(0, 300)}`);
      for (const l of DELTA) assert.ok(!res.all.includes(l), `a PML2 delta line after compaction on a PML1: ${l.slice(0, 120)}`);
    },
    none: (res) => { sizes(res); silentSlots(res); noPm(res); assert.ok(!res.all.includes(PML1_NOW), "PML1_NOW on a route that delivers none"); },
    workflow: (res) => { sizes(res); assert.ok(res.all.includes("[pm-instructions role=workflow"), `no workflow block: ${res.all.slice(0, 300)}`); },
    fallback: (res) => {
      sizes(res);
      silentSlots(res);
      const note = res.first.split("\n").find((l) => l.startsWith("[pm-session]") && l.includes("bin/pm-instructions"));
      assert.ok(note, `no [pm-session] fallback note naming bin/pm-instructions: ${res.first.slice(0, 400)}`);
    },
    // parts-without-part0: a refused PM command — the slots print parts, the writer prints no part 0, each head marks it.
    "parts-without-part0": (res) => {
      sizes(res);
      assert.ok(!PARTS_NOTICE_RE.test(res.first) && !HEADER_RE.test(res.first), `a refused command printed a part 0: ${res.first.slice(0, 300)}`);
      const printed = res.slots.filter(Boolean);
      assert.ok(printed.length > 0, "the slots decide from the prompt alone and print the parts");
      for (const c of printed) assert.ok(PART_HEAD_RE.test(c) && c.split("\n")[0].includes("part 0"), `the head says the part is valid only with its part 0: ${c.split("\n")[0]}`);
    },
  };
  return { makeApi, EXPECT };
}

module.exports = { make, withEnv, PART_HEAD_RE, PARTS_NOTICE_RE };
